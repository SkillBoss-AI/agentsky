// Docker failures keep Docker's reason, and removal is idempotent only where Docker
// proves another remover (the VM watchdog) already removed the container.
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DockerCommandError, dockerCommand, removeContainers } from "./worker-docker-command";

let directory: string;
let path: string | undefined;

type Reply = { code: number; stderr?: string; stdout?: string; hang?: boolean };
/** A scripted `docker`: each verb answers from the table (a list answers in turn, its
 *  last reply repeating), and every call is logged. */
function fakeDocker(table: Record<string, Reply | Reply[]>) {
  const answer = (reply: Reply) => reply.hang ? "exec sleep 60" : `printf '%s' '${reply.stdout ?? ""}'; printf '%s\\n' '${(reply.stderr ?? "").replace(/'/g, "")}' >&2; exit ${reply.code}`;
  const cases = Object.entries(table).map(([match, value], index) => {
    const replies = Array.isArray(value) ? value : [value];
    const counter = join(directory, `count-${index}`);
    const steps = replies.map((reply, step) => step === replies.length - 1 ? `      *) ${answer(reply)};;` : `      ${step}) ${answer(reply)};;`).join("\n");
    return `  *"${match}"*) n=$(cat "${counter}" 2>/dev/null || echo 0); echo $((n + 1)) > "${counter}"\n    case "$n" in\n${steps}\n    esac;;`;
  }).join("\n");
  writeFileSync(join(directory, "docker"), `#!/bin/sh\necho "$*" >> "${join(directory, "calls")}"\ncase "$*" in\n${cases}\n  *) exit 0;;\nesac\n`);
  chmodSync(join(directory, "docker"), 0o755);
}
const calls = () => { try { return readFileSync(join(directory, "calls"), "utf8").trim().split("\n"); } catch { return []; } };

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "fake-docker-"));
  path = process.env.PATH;
  process.env.PATH = `${directory}:${path}`;
});
afterEach(() => {
  process.env.PATH = path;
  rmSync(directory, { recursive: true, force: true });
});

describe("dockerCommand", () => {
  it("keeps Docker's reason in the error", async () => {
    fakeDocker({ "rm --force a": { code: 1, stderr: "Error response from daemon: removal of container a is already in progress" } });
    const error = await dockerCommand(["rm", "--force", "a"]).catch(caught => caught);
    expect(error).toBeInstanceOf(DockerCommandError);
    expect(error.message).toBe("Docker rm failed with exit code 1: Error response from daemon: removal of container a is already in progress");
    expect(error).toMatchObject({ exitCode: 1, args: ["rm", "--force", "a"] });
  });
});

describe("removeContainers", () => {
  it("accepts a container another remover already removed, once inspect proves it gone", async () => {
    fakeDocker({
      "rm --force a b": { code: 1, stderr: "Error response from daemon: No such container: b" },
      "inspect --type container --format {{.Id}} a": { code: 1, stderr: "Error: No such object: a" },
      "inspect --type container --format {{.Id}} b": { code: 1, stderr: "Error: No such object: b" },
    });
    await expect(removeContainers(["a", "b"])).resolves.toBeUndefined();
    expect(calls()).toEqual(["rm --force a b", "inspect --type container --format {{.Id}} a", "inspect --type container --format {{.Id}} b"]);
  });

  it("removes strictly a container that still exists after a not-found refusal", async () => {
    fakeDocker({
      "rm --force a b": { code: 1, stderr: "Error response from daemon: No such container: b" },
      "inspect --type container --format {{.Id}} a": { code: 0, stdout: "a" },
      "inspect --type container --format {{.Id}} b": { code: 1, stderr: "Error: No such object: b" },
      "rm --force a": { code: 1, stderr: "Error response from daemon: cannot remove container a: device busy" },
    });
    await expect(removeContainers(["a", "b"])).rejects.toThrow(/device busy/);
  });

  it("fails on any other removal error, even next to a not-found line", async () => {
    fakeDocker({ "rm --force a b": { code: 1, stderr: "Error response from daemon: No such container: b\nError response from daemon: cannot remove container a: permission denied" } });
    await expect(removeContainers(["a", "b"])).rejects.toThrow(/permission denied/);
    expect(calls()).toEqual(["rm --force a b"]);
  });

  it("fails when inspect cannot prove the container is gone", async () => {
    fakeDocker({
      "rm --force a": { code: 1, stderr: "Error response from daemon: No such container: a" },
      "inspect --type container --format {{.Id}} a": { code: 1, stderr: "Cannot connect to the Docker daemon" },
    });
    await expect(removeContainers(["a"])).rejects.toThrow(/Cannot connect/);
  });

  it("stops a hung initial Docker removal at the cleanup deadline", async () => {
    fakeDocker({ "rm --force a": { code: 0, hang: true } });
    const started = Date.now();
    await expect(removeContainers(["a"], { waitMs: 1_000 })).rejects.toBeInstanceOf(DockerCommandError);
    expect(Date.now() - started).toBeLessThan(4_000);
    expect(calls()).toEqual(["rm --force a"]);
  });

  it("stops a hung inspect instead of waiting past the cleanup deadline", async () => {
    fakeDocker({
      "rm --force a": { code: 1, stderr: "Error response from daemon: removal of container a is already in progress" },
      "inspect --type container --format {{.Id}} a": { code: 0, hang: true },
    });
    const started = Date.now();
    await expect(removeContainers(["a"], { waitMs: 2_000 })).rejects.toThrow("removal of container a is already in progress");
    expect(Date.now() - started).toBeLessThan(4_000);
    expect(calls()).toEqual(["rm --force a", "inspect --type container --format {{.Id}} a"]);
  });

  const inProgress = "Error response from daemon: removal of container a is already in progress";
  const present = { code: 0, stdout: "a" };
  const gone = { code: 1, stderr: "Error: No such object: a" };

  it("waits out a removal already in progress until inspect proves the container gone", async () => {
    fakeDocker({ "rm --force a": { code: 1, stderr: inProgress }, "inspect --type container --format {{.Id}} a": [present, present, gone] });
    await expect(removeContainers(["a"], { waitMs: 5_000, intervalMs: 10 })).resolves.toBeUndefined();
    expect(calls()).toEqual(["rm --force a", ...Array(3).fill("inspect --type container --format {{.Id}} a")]);
  });

  it("fails with Docker's refusal when the in-progress container is still present at the deadline", async () => {
    fakeDocker({ "rm --force a": { code: 1, stderr: inProgress }, "inspect --type container --format {{.Id}} a": present });
    const started = Date.now();
    const error = await removeContainers(["a"], { waitMs: 300, intervalMs: 10 }).catch(caught => caught);
    expect(error).toBeInstanceOf(DockerCommandError);
    expect(error.message).toContain(inProgress);
    expect(Date.now() - started).toBeGreaterThanOrEqual(300);
    // Never a second, unconditional removal while another remover holds it.
    expect(calls().filter(call => call.startsWith("rm "))).toEqual(["rm --force a"]);
  });

  it("fails at once on an in-progress refusal reported beside any other error", async () => {
    fakeDocker({ "rm --force a b": { code: 1, stderr: `${inProgress}\nError response from daemon: cannot remove container b: permission denied` } });
    await expect(removeContainers(["a", "b"], { waitMs: 5_000, intervalMs: 10 })).rejects.toThrow(/permission denied/);
    expect(calls()).toEqual(["rm --force a b"]);
  });
});
