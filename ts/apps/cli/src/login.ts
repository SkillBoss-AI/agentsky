// `sky auth login` (RFC-0036 §8.2): browser handoff — PKCE verifier/challenge
// + loopback listener; the consent page mints via a single-use grant. The
// --no-browser path polls /cli/poll (device-code pattern).
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { hostname } from "node:os";
import { spawn } from "node:child_process";
import { api } from "./api.js";
import { apiBase, consoleBase, loadConfig, saveConfig } from "./config.js";
import { syncLocalAccess } from "./local-access.js";
import { USER_AGENT } from "./version.js";

type LoginResult = { token: string; user: { email: string | null }; universe: { slug: string } | null };

function b64url(buf: Buffer): string {
  return buf.toString("base64url");
}

/** Opens `url` in the default browser; the caller prints it as the fallback. */
export function openBrowser(url: string): void {
  const cmd =
    process.platform === "darwin" ? "open" : process.platform === "win32" ? "start" : "xdg-open";
  try {
    spawn(cmd, [url], { stdio: "ignore", detached: true }).unref();
  } catch {
    // fall back to the printed URL
  }
}

export async function login(opts: { noBrowser?: boolean }): Promise<void> {
  const verifier = b64url(randomBytes(32));
  const challenge = b64url(createHash("sha256").update(verifier).digest());
  const result = opts.noBrowser
    ? await headlessLogin(verifier, challenge)
    : await browserLogin(verifier, challenge);

  saveConfig({
    ...loadConfig(),
    apiBase: apiBase(),
    token: result.token,
    email: result.user.email ?? undefined,
    currentUniverse: undefined, // personal by default
  });
  console.log(
    `Logged in as ${result.user.email ?? "you"}${result.universe ? ` (universe: ${result.universe.slug})` : ""}`,
  );
  for (const line of syncLocalAccess(result.token)) console.log(line);
}

async function browserLogin(verifier: string, challenge: string): Promise<LoginResult> {
  const state = b64url(randomBytes(16));
  const code = await new Promise<string>((resolve, reject) => {
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (url.pathname !== "/callback") {
        res.writeHead(404).end();
        return;
      }
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end("<p>Logged in — you can close this tab and return to your terminal.</p>");
      const got = url.searchParams.get("code");
      if (url.searchParams.get("state") !== state || !got) {
        reject(new Error("login callback state mismatch"));
      } else {
        resolve(got);
      }
      server.close();
    });
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      const authorizeUrl =
        `${consoleBase()}/cli/authorize?state=${state}&port=${port}` +
        `&challenge=${encodeURIComponent(challenge)}&scopes=read,write`;
      console.log("Opening your browser to authorize this machine…");
      console.log(`If it doesn't open, visit:\n  ${authorizeUrl}`);
      openBrowser(authorizeUrl);
    });
    setTimeout(() => {
      server.close();
      reject(new Error("login timed out after 10 minutes"));
    }, 10 * 60 * 1000).unref();
  });

  return api<LoginResult>(
    "POST",
    "/cli/token-exchange",
    { code, verifier, clientName: `cli ${hostname()}` },
    { auth: false },
  );
}

async function headlessLogin(verifier: string, challenge: string): Promise<LoginResult> {
  const request = b64url(randomBytes(24));
  const authorizeUrl =
    `${consoleBase()}/cli/authorize?request=${request}` +
    `&challenge=${encodeURIComponent(challenge)}&scopes=read,write`;
  console.log(`Visit this URL on any device to authorize:\n  ${authorizeUrl}\n`);
  process.stdout.write("Waiting for approval…");

  const deadline = Date.now() + 10 * 60 * 1000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 3000));
    const res = await fetch(
      `${apiBase()}/cli/poll?request=${request}&verifier=${encodeURIComponent(verifier)}` +
        `&clientName=${encodeURIComponent(`cli ${hostname()}`)}`,
      { headers: { "user-agent": USER_AGENT } },
    );
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as {
        error?: { message?: string };
      } | null;
      throw new Error(body?.error?.message ?? `poll failed (${res.status})`);
    }
    const body = (await res.json()) as ({ status: "pending" } | ({ status: "approved" } & LoginResult));
    if (body.status === "approved") {
      console.log(" approved.");
      return body;
    }
    process.stdout.write(".");
  }
  throw new Error("login timed out after 10 minutes");
}
