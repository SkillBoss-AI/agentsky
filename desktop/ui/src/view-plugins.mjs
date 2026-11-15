import { useEffect, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { currentWorkspace, onWorkspaceChanged } from "./thread-actions.mjs";
import { viewsOff } from "./web-plugins.mjs";

const REREAD_MS = 60_000;
const NONE = [];

/**
 * The display-map views the right panel leaves out, as on the web (`useViewsOff`): the views of every pre-installed
 * view plugin (Story, Background tasks, Status board, Code, Files) the workspace switched off or uninstalled, read from
 * `GET /v1/plugins?view=yours&source=view`. Until the first answer, and after a failed first read, nothing is left out,
 * so the panel is the official build's; a later failed read keeps the last answer. A Plugin change here, a workspace
 * or account change, focus and a minute's wait read it again.
 */
export function useViewsOff() {
  const [epoch, setEpoch] = useState(0);
  const [off, setOff] = useState(null);
  const workspace = currentWorkspace();
  const key = `${workspace}:${epoch}`;
  useEffect(() => {
    const changed = () => setEpoch((value) => value + 1);
    const stopWorkspace = onWorkspaceChanged(changed);
    const stopAuth = bridge.on("auth:changed", changed);
    window.addEventListener("agentsky:plugins-changed", changed);
    return () => { stopWorkspace(); stopAuth(); window.removeEventListener("agentsky:plugins-changed", changed); };
  }, []);
  useEffect(() => {
    if (typeof bridge.plugins?.catalog !== "function") return;
    let stopped = false;
    let generation = 0;
    const refresh = () => {
      const current = ++generation;
      bridge.plugins.catalog({ view: "yours", source: "view" }).then((answer) => {
        if (stopped || current !== generation) return;
        setOff({ workspace, views: viewsOff((answer?.data ?? []).filter((plugin) => plugin.status === "added").map((plugin) => plugin.id)) });
      }).catch(() => {});
    };
    refresh();
    const timer = setInterval(refresh, REREAD_MS);
    window.addEventListener("focus", refresh);
    return () => { stopped = true; clearInterval(timer); window.removeEventListener("focus", refresh); };
  }, [key]);
  return off?.workspace === workspace ? off.views : NONE;
}
