import * as bridge from "./bridge.mjs";
import { openPage } from "./pages.mjs";
import { routineAgent } from "./web-agent-details.mjs";

/**
 * Opens an automation where automations are edited: on its agent's details when it runs a saved agent, and in
 * Settings › Automations when it runs in an existing chat. A panel only ever links here; it does not edit routines.
 */
export async function manageRoutine(routineId) {
  const routine = routineId ? await bridge.routines.get({ id: routineId }).catch(() => null) : null;
  const agent = routine ? routineAgent(routine) : null;
  if (agent) openPage("market", { agent, routine: routineId });
  else openPage("settings", { section: "automations", routine: routineId ?? null });
}
