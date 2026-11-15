import { html } from "htm/preact/standalone";
import { AGENT_LOGOS } from "./web-logos.mjs";
import { Avatar } from "./parts.mjs";


/** An engine's official mark, as the web draws it; an engine without one shows its initials. `agentType` may be an engine type or a saved agent's engine type. */
export function EngineMark({ agentType, name = agentType, size = 18 }) {
  const mark = AGENT_LOGOS[String(agentType ?? "").toLowerCase()];
  if (!mark) return html`<${Avatar} seed=${agentType ?? name} name=${name || "?"} size=${size} />`;
  return html`<img class=${`engine-mark ${mark.invert ? "is-inverted" : ""}`} src=${mark.src} width=${size} height=${size} alt="" aria-hidden="true" />`;
}
