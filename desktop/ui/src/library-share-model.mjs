/** Translate existing document identities without guessing server permissions. */
export function libraryFileRef(source) {
  if (!source) return null;
  if (source.kind && ["file", "task_file", "memory_note", "skill_file", "artifact", "platform_artifact", "agent_prompt"].includes(source.kind)) return source;
  if (source.libraryRef) return source.libraryRef;
  if (source.agentPromptId) return { kind: "agent_prompt", agentId: source.agentPromptId };
  if (source.contextRef?.kind === "agent") return { kind: "agent_prompt", agentId: `agent_${source.contextRef.agentId.replace(/^agent_/, "")}` };
  if (source.platformArtifactId) return { kind: "platform_artifact", artifactId: source.platformArtifactId, ...(typeof source.path === "string" ? { path: source.path } : {}) };
  if (source.artifactId) return { kind: "artifact", artifactId: source.artifactId };
  // A meeting note shared since 2026-10-25 is an artifact; one shared before is a workspace file.
  if (source.shared?.artifactId) return { kind: "artifact", artifactId: source.shared.artifactId };
  if (source.fileId || (source.shared?.uploaded && source.shared?.id)) return { kind: "file", fileId: source.fileId ?? source.shared.id, ...(source.sessionId ? { sessionId: source.sessionId } : {}) };
  if (source.taskId && source.path) return { kind: "task_file", taskId: source.taskId, path: source.path };
  if (source.storeId && (source.memoryId || source.noteId)) return { kind: "memory_note", storeId: source.storeId, memoryId: source.memoryId ?? source.noteId };
  if (source.skillId && source.path) return { kind: "skill_file", skillId: source.skillId, path: source.path };
  return null;
}

/** Keep the dialog open when a note upload refreshes its row's metadata. */
export function libraryShareKey(source) {
  const identity = source?.noteFile ? { noteFile: source.noteFile } : source?.skillId ? { skillId: source.skillId, path: source.path ?? null } : libraryFileRef(source);
  return JSON.stringify([identity, identity?.kind === "artifact" ? null : source?.workspace ?? null]);
}

/** The opening message of a chat that carries on from one version of a published result. Same words as the web's. */
export function publishedResultSeed(name, id, version) {
  return `Start from “${name}” (artifact ${id}), as it was at version ${version}. Read that version with read_artifact_file, and name base_version ${version} if you save over it.\n\n---\n\nMy request: `;
}

/** The sites a person typed that may frame a file. */
export function frameSitesFrom(text) {
  return String(text).split(/[\s,]+/).map((site) => site.trim().toLowerCase().replace(/\/$/, "")).filter(Boolean);
}

/** The agent's user-owned Instructions document, opened from agent rows and search results. */
export function agentPromptTarget(agentId, { name = "Instructions", workspace = null, line = null } = {}) {
  const id = `agent_${agentId.replace(/^agent_/, "")}`;
  if (Number.isSafeInteger(line) && line > 0 && name.endsWith(`:${line}`)) name = name.slice(0, -String(line).length - 1);
  return { agentPromptId: id, libraryRef: { kind: "agent_prompt", agentId: id }, name, workspace, url: `agentsky:agent-prompt/${encodeURIComponent(id)}` };
}

/**
 * Where a file's sharing stands, in the chat's three levels: "link" when its public link is on, "workspace" when the
 * workspace can open it, else "private". The web's file Share dialog reads the same.
 */
export function fileShareLevel(link) {
  if (link?.publicEnabled) return "link";
  return link && link.workspaceAccess !== "none" ? "workspace" : "private";
}

/** The levels a file offers: Everyone in the workspace only when it has one. */
export function fileShareLevels(link) {
  return ["private", ...(link?.workspace ? ["workspace"] : []), "link"];
}

/** The save that moves a file to `level`, keeping the workspace's role when the workspace already had one. */
export function fileShareLevelChange(level, link) {
  if (level === "link") return { publicEnabled: true };
  if (level === "workspace") return { publicEnabled: false, workspaceAccess: link.workspaceAccess !== "none" ? link.workspaceAccess : "view" };
  return { publicEnabled: false, workspaceAccess: "none" };
}

/**
 * The save that gives `email` view access: a workspace member by their user, anyone else as a guest (a file kept as an
 * artifact has no guests, so an address outside the workspace is refused). Null when the address already has access
 * or cannot be added.
 */
export function fileShareAdd(email, link, availableMembers = [], { guests = true } = {}) {
  const address = String(email ?? "").trim().toLowerCase();
  if (!address) return null;
  const member = availableMembers.find((entry) => entry.email?.toLowerCase() === address);
  if (member) return link.members.some((entry) => entry.userId === member.userId) ? null : { members: [...link.members, { userId: member.userId, access: "view" }] };
  if (!guests || (link.guests ?? []).some((guest) => guest.email === address)) return null;
  return { guests: [...(link.guests ?? []), { email: address, access: "view" }] };
}

/** The links request for a save or a revoke; a revoke names only the link, as the server's DELETE accepts nothing else. */
export function libraryLinkRequest({ ref, workspace, link, artifact = null, change = {}, revoke = false }) {
  const selector = { ref, workspace, revision: link.revision, ...(artifact ? { sharingRevision: artifact.sharingRevision } : {}) };
  return revoke ? selector : { ...selector, workspaceAccess: link.workspaceAccess, members: link.members, ...(link.guests ? { guests: link.guests } : {}), publicEnabled: link.publicEnabled, ...change };
}
