// sky harness — manage workspace harnesses: init / verify / push.
// Talks only to the public /api/v1/harnesses surface; no SDK internals.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { harnessProfileSchema } from "@agent/spec";
import { api, ApiError } from "./api.js";

// ---------------------------------------------------------------------------
// Types from the public API
// ---------------------------------------------------------------------------

type ApiHarness = {
  id: string;
  handle: string;
  name: string;
  versions: Array<{ version: string; status: string; created_at: string }>;
};

type ApiHarnessVersion = {
  id: string;
  version: string;
  status: string;
  created_at: string;
};

// ---------------------------------------------------------------------------
// harness.json helpers
// ---------------------------------------------------------------------------

const HARNESS_FILE = "harness.json";

function harnessFilePath(dir: string): string {
  return join(resolve(dir), HARNESS_FILE);
}

function readHarnessFile(dir: string): unknown {
  const path = harnessFilePath(dir);
  if (!existsSync(path)) {
    throw new Error(`no ${HARNESS_FILE} found in ${resolve(dir)} — run \`sky harness init\` first`);
  }
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (err) {
    throw new Error(`could not parse ${path}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

// ---------------------------------------------------------------------------
// sky harness init [dir]
// ---------------------------------------------------------------------------

const INIT_SKELETON = {
  id: "my_harness",
  name: "My Harness",
  version: "0.1.0",
  distribution: {
    // choose one distribution kind and remove the others:
    npx: { package: "@your-scope/my-harness@0.1.0" },
    // uvx: "my-harness==0.1.0",
    // binary: { url: "https://example.com/my-harness-linux-amd64", sha256: "..." },
  },
  // optional: declare the tools this harness exposes
  // tools: [{ id: "bash", kind: "execute", title: "Shell" }],
  // optional: feature flags
  // features: ["subagents"],
};

const INIT_COMMENT = `\
# harness.json — workspace harness profile skeleton
# Validate locally: sky harness verify .
# Submit:          sky harness push .
# Full schema:     https://agentsky.dev/docs/harness-profile
`;

export function harnessInit(dir: string): void {
  const path = harnessFilePath(dir);
  if (existsSync(path)) {
    throw new Error(`${path} already exists — delete it to re-init`);
  }
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(INIT_SKELETON, null, 2)}\n`);
  console.log(`Created ${path}`);
  console.log(INIT_COMMENT);
}

// ---------------------------------------------------------------------------
// sky harness verify [dir] [--handle @listing]
// ---------------------------------------------------------------------------

export type VerifyOptions = {
  handle?: string;
};

export async function harnessVerify(dir: string, opts: VerifyOptions): Promise<void> {
  // 1. Local schema validation.
  const raw = readHarnessFile(dir);
  const parsed = harnessProfileSchema.safeParse(raw);
  if (!parsed.success) {
    console.error("harness.json schema errors:");
    for (const issue of parsed.error.issues) {
      const path = issue.path.length ? issue.path.join(".") : "(root)";
      console.error(`  ${path}: ${issue.message}`);
    }
    process.exit(1);
  }
  console.log(`harness.json  ok  (id: ${parsed.data.id}, version: ${parsed.data.version})`);

  if (!opts.handle) return;

  // 2. Remote conformance run.
  const rawHandle = opts.handle.replace(/^@/, "");
  console.log(`Starting conformance run for @${rawHandle}…`);

  let runId: string;
  try {
    const { run } = await api<{ run: { id: string; status: string } }>(
      "POST",
      `/catalog/listings/${encodeURIComponent(rawHandle)}/conformance`,
    );
    runId = run.id;
    console.log(`  run ${runId}  status: ${run.status}`);
  } catch (err) {
    if (err instanceof ApiError) {
      console.error(`sky: conformance start failed — ${err.message} (${err.code})`);
    } else {
      console.error(`sky: conformance start failed — ${String(err)}`);
    }
    process.exit(1);
  }

  // 3. Poll until finished.
  const pollMs = 4_000;
  const maxWaitMs = 5 * 60 * 1_000;
  const deadline = Date.now() + maxWaitMs;

  while (Date.now() < deadline) {
    await new Promise<void>((r) => setTimeout(r, pollMs));
    try {
      const { run } = await api<{
        run: {
          id: string;
          status: string;
          required_passed?: boolean;
          all_passed?: boolean;
          report?: {
            checks: Array<{
              id: string;
              required: boolean;
              status: string;
              reason: string | null;
              seconds: number;
            }>;
          };
          reason?: string | null;
        };
      }>("GET", `/catalog/listings/${encodeURIComponent(rawHandle)}/conformance`);

      if (run.status === "running") {
        process.stdout.write(".");
        continue;
      }
      process.stdout.write("\n");

      if (run.status === "failed") {
        console.error(`conformance run failed: ${run.reason ?? "unknown reason"}`);
        process.exit(1);
      }

      // Finished — print the checks.
      console.log(`\nConformance report for @${rawHandle}`);
      console.log(
        `  required_passed: ${run.required_passed ? "yes" : "no"}  all_passed: ${run.all_passed ? "yes" : "no"}`,
      );
      if (run.report?.checks) {
        for (const check of run.report.checks) {
          const icon = check.status === "pass" ? "✓" : check.status === "skipped" ? "–" : "✗";
          const req = check.required ? " [required]" : "";
          console.log(`  ${icon} ${check.id}${req} — ${check.reason ?? check.status} (${check.seconds}s)`);
        }
      }
      if (!run.required_passed) process.exit(1);
      return;
    } catch (err) {
      console.error(`\nsky: conformance poll failed — ${err instanceof Error ? err.message : String(err)}`);
      process.exit(1);
    }
  }

  console.error("\nsky: timed out waiting for conformance run (5 min)");
  process.exit(1);
}

// ---------------------------------------------------------------------------
// sky harness push [dir] [--version X]
// ---------------------------------------------------------------------------

export type PushOptions = {
  version?: string;
};

export async function harnessPush(dir: string, opts: PushOptions): Promise<void> {
  const raw = readHarnessFile(dir);
  const parsed = harnessProfileSchema.safeParse(raw);
  if (!parsed.success) {
    console.error("harness.json is invalid — run `sky harness verify` first:");
    for (const issue of parsed.error.issues) {
      const path = issue.path.length ? issue.path.join(".") : "(root)";
      console.error(`  ${path}: ${issue.message}`);
    }
    process.exit(1);
  }

  const profile = parsed.data;
  const version = opts.version ?? profile.version;
  const handle = profile.id;

  // Check whether the harness already exists by listing workspace harnesses.
  let existing: ApiHarness | undefined;
  try {
    const { harnesses } = await api<{ harnesses: ApiHarness[] }>("GET", "/harnesses");
    existing = harnesses.find((h) => h.handle === handle);
  } catch (err) {
    if (!(err instanceof ApiError && err.status === 404)) throw err;
  }

  if (!existing) {
    // Create the harness.
    const { harness } = await api<{ harness: ApiHarness }>("POST", "/harnesses", {
      handle,
      name: profile.name,
      profile,
      model_billing: "gateway",
    });
    existing = harness;
    console.log(`Created harness  ${harness.id}  handle: ${harness.handle}`);
  } else {
    console.log(`Harness exists  ${existing.id}  handle: ${existing.handle}`);
  }

  // Submit a new version.
  const { version: ver } = await api<{ version: ApiHarnessVersion }>(
    "POST",
    `/harnesses/${encodeURIComponent(existing.id)}/versions`,
    { version, profile },
  );

  console.log(
    `Version ${ver.version}  status: ${ver.status}  id: ${ver.id}  created: ${ver.created_at}`,
  );
  console.log(
    `\nNext step: run conformance\n  sky harness verify . --handle @${handle}`,
  );
}
