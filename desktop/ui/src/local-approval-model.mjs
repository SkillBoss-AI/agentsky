import { permissionModeName } from "./permission-modes.mjs";

/** What a waiting chat's live line says: the command it asks to run, shortened to fit one line. */
export function waitingLine(command, t, max = 60) {
  const shown = command.length > max ? `${command.slice(0, max - 1)}…` : command;
  return shown ? t("Waiting for you to allow {command}", { command: shown }) : t("Waiting for you to allow a command");
}

/**
 * What an open command prompt says on its Ask card, in the confirm form: the title asks the question, the rows say it
 * once (the whole command, in monospace, then what it can do or that it cannot be undone), and Deny comes before Allow, the
 * filled one. `prompt` is one of the shell's open prompts (`{ command, reaches, undoable, mode }`); `say` translates. A
 * command that deletes files asks only because of the chat's own mode, so the card names that mode in the picker's words.
 */
export function approvalCardWords(prompt, say) {
  const command = String(prompt?.command ?? "");
  const reaches = Array.isArray(prompt?.reaches) && prompt.reaches.length ? prompt.reaches : null;
  const undoable = prompt?.undoable !== false;
  const effect = reaches
    ? say("It can {reaches}, outside the apps you allowed for computer use.", { reaches: reaches.map((reach) => say(reach)).join(say(", ")) })
    : say("It deletes or overwrites files or git history that may not come back.");
  return {
    title: say("Allow this command?"),
    summary: [{ label: say("Command"), value: command, code: true }, { label: say("What it does"), value: effect }],
    status: undoable && reaches ? say("It runs once, after Touch ID or your password. The agent asks again for every command like it.") : deleteStatus(prompt?.mode, say),
    deny: say("Deny"),
    allow: say("Allow"),
  };
}

function deleteStatus(mode, say) {
  const name = permissionModeName(mode);
  return name ? say("It runs once. This chat is on {mode}, so commands that delete files ask first.", { mode: say(name) }) : say("It runs once. The agent asks again for every command like it.");
}
