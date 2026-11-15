let files = [];

/** Holds an OS file-drop intent until the new-chat composer has mounted. */
export function stageDockFiles(next) {
  files.push(...next);
  window.dispatchEvent(new Event("agentsky:dock-files"));
}

/** Takes each file-drop intent once, independently in each renderer. */
export function takeDockFiles() {
  const taken = files;
  files = [];
  return taken;
}
