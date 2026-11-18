import { safeRelative } from "../ids";

export interface VirtualDisk {
  files: Record<string, string>;
}

export function diskRead(disk: VirtualDisk, path: string): string | null {
  return Object.prototype.hasOwnProperty.call(disk.files, path) ? disk.files[path]! : null;
}

export function diskWrite(disk: VirtualDisk, path: string, content: string): void {
  disk.files[path] = content;
}

export function diskList(disk: VirtualDisk, dir: string): string[] {
  const prefix = dir ? `${dir}/` : "";
  const names = new Set<string>();
  for (const path of Object.keys(disk.files)) {
    if (!path.startsWith(prefix)) continue;
    const rest = path.slice(prefix.length);
    const name = rest.split("/")[0];
    if (name) names.add(name);
  }
  return [...names].sort();
}

export function diskRemoveTree(disk: VirtualDisk, dir: string): void {
  const prefix = `${dir}/`;
  for (const path of Object.keys(disk.files)) {
    if (path === dir || path.startsWith(prefix)) delete disk.files[path];
  }
}

/**
 * A small command language for the in-memory machine used in the browser and in CI
 * when Docker or a cloud API is not the thing under test. `echo`, `pwd`, `ls`, `cat`,
 * `mkdir` and `touch`, including `echo text > file`.
 */
export function runVirtualCommand(disk: VirtualDisk, cwd: string, command: string): { exitCode: number; stdout: string; stderr: string } {
  const trimmed = command.trim();
  const redirect = /^(.*?)(?:\s*(>>|>)\s*(\S+))\s*$/.exec(trimmed);
  const body = redirect ? redirect[1]!.trim() : trimmed;
  const tokens = splitWords(body);
  const op = tokens[0] ?? "";
  const resolve = (input: string) => {
    if (!input || input === ".") return cwd;
    const relative = input.startsWith("/") ? input.slice(1) : `${cwd}/${input}`;
    return safeRelative(relative);
  };
  let stdout = "";
  let stderr = "";
  let exitCode = 0;
  try {
    if (op === "pwd") stdout = `/${cwd}\n`;
    else if (op === "echo") stdout = `${tokens.slice(1).join(" ")}\n`;
    else if (op === "ls") {
      const dir = resolve(tokens[1] ?? ".");
      stdout = `${diskList(disk, dir).join("\n")}${diskList(disk, dir).length ? "\n" : ""}`;
    } else if (op === "cat") {
      const file = resolve(tokens[1] ?? "");
      const text = diskRead(disk, file);
      if (text === null) { stderr = `cat: ${tokens[1]}: No such file\n`; exitCode = 1; }
      else stdout = text.endsWith("\n") || text === "" ? text : `${text}\n`;
    } else if (op === "mkdir") {
      const file = resolve(tokens[tokens.length - 1] ?? "");
      diskWrite(disk, `${file}/.keep`, "");
    } else if (op === "touch") {
      const file = resolve(tokens[1] ?? "");
      if (diskRead(disk, file) === null) diskWrite(disk, file, "");
    } else if (op === "true") {
      stdout = "";
    } else {
      stderr = `command not found: ${op}\n`;
      exitCode = 127;
    }
  } catch (error) {
    stderr = `${error instanceof Error ? error.message : String(error)}\n`;
    exitCode = 1;
  }
  if (redirect && exitCode === 0) {
    const file = resolve(redirect[3]!);
    const previous = redirect[2] === ">>" ? (diskRead(disk, file) ?? "") : "";
    diskWrite(disk, file, previous + stdout);
    stdout = "";
  }
  return { exitCode, stdout, stderr };
}

function splitWords(body: string): string[] {
  const words: string[] = [];
  const pattern = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(body))) words.push(match[1] ?? match[2] ?? match[3] ?? "");
  return words;
}
