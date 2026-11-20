/** A path inside an agent workspace: relative, with no parent segments. */
export function safeRelative(input: string): string {
  if (typeof input !== "string" || !input.trim()) throw new Error("invalid_path");
  if (input.startsWith("/") || input.includes("\\") || input.includes("\0")) throw new Error("invalid_path");
  const parts = input.split("/").filter((part) => part.length > 0);
  if (!parts.length || parts.some((part) => part === "." || part === "..")) throw new Error("invalid_path");
  return parts.join("/");
}

/** A stable token safe for directory names, instance names and cgroup names. */
export function slug(input: string, max = 40): string {
  const cleaned = input.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  const base = cleaned.slice(0, max).replace(/-+$/g, "") || "agent";
  return base;
}

export function newId(prefix: string): string {
  const bytes = new Uint8Array(8);
  const cryptoRef = globalThis.crypto;
  if (cryptoRef?.getRandomValues) cryptoRef.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${prefix}_${hex}`;
}

/** A machine that belongs to one teammate, not the workspace's shared machine. */
export function dedicatedMachineKey(workspaceId: string, agentId: string): string {
  return `${slug(workspaceId, 24)}--agent-${slug(agentId, 24)}`;
}

/** GCP instance names are lowercase and at most 63 characters. */
export function machineName(machineKey: string): string {
  const body = slug(machineKey, 40);
  return `agentsky-${body}`.slice(0, 63).replace(/-$/g, "");
}
