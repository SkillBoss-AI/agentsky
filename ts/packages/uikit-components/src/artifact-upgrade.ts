/** Every word the older-file upgrade shows, the same on the web and the Mac. */
export const ARTIFACT_UPGRADE_COPY = {
  menu: "Upgrade…",
  title: "Upgrade {name}",
  intro: "Upgraded files can have comments. Links, sharing and every saved version stay as they are. The file can't be edited while it copies. You can cancel until copying finishes. After that, the upgrade can't be undone.",
  upgrade: "Upgrade",
  notNow: "Not now",
  preparing: "Getting the file ready…",
  copying: "Copying saved versions…",
  copyingVersion: "Copying version {version} of {total}…",
  paused: "This upgrade is paused. The file can't be edited until you continue or cancel. Once copying finishes, the upgrade can't be undone.",
  resume: "Continue",
  cancel: "Cancel upgrade",
  cancelling: "Cancelling…",
  finishing: "Finishing…",
  finishBody: "Copying finished, so this upgrade can't be undone. Finish it to use the file again.",
  finish: "Finish",
  stale: "This file changed after the upgrade began, so nothing was moved.",
  startOver: "Start over",
  interruptedCancel: "Cancelling this upgrade didn't finish.",
  finishCancel: "Finish cancelling",
  done: "{name} is upgraded and can have comments.",
  close: "Done",
  unavailable: "Upgrades aren't available right now. Your file hasn't changed.",
  retry: "Try again",
  stoppedError: "The upgrade stopped. Your progress is saved, so you can try again.",
  ownerError: "This needs your own account. Sign in with a personal key that isn't limited to one workspace.",
  oneWayError: "Copying has already finished, so this upgrade can't be cancelled. Finish it to use the file again.",
  noticeTitle: "Upgrade not finished",
  noticeBody: "{name} can't be edited until this upgrade ends.",
  noticeAction: "Continue",
} as const;

export type ArtifactUpgradeStage = "ready" | "bound" | "verified" | "copying" | "imported" | "forwarded" | "active" | "stale" | "cancelling";

/** One file's upgrade as the platform reports it. */
export type ArtifactUpgradeState = {
  source_id: string; name: string; target_id: string | null; stage: ArtifactUpgradeStage;
  new_starts_enabled?: boolean; can_cancel: boolean; needs_acceptance: boolean;
  current_version: number; imported_version?: number;
};

export type ArtifactUpgradeAction = "advance" | "restart" | "cancel" | "close";

export type ArtifactUpgradeView = {
  body: string;
  /** Present while versions copy, for the progress line. */
  progress: { value: number; max: number } | null;
  primary: { label: string; action: ArtifactUpgradeAction } | null;
  secondary: { label: string; action: ArtifactUpgradeAction; disabled?: boolean } | null;
};

function fill(text: string, values: Record<string, string | number>) {
  return text.replace(/\{(\w+)\}/g, (match, name) => (name in values ? String(values[name]) : match));
}

/** What the dialog says and offers for one state. `running` is a step loop in flight; `stopping` is a cancel waiting on it. */
export function artifactUpgradeView(state: ArtifactUpgradeState, { running = false, stopping = false }: { running?: boolean; stopping?: boolean } = {}): ArtifactUpgradeView {
  const copy = ARTIFACT_UPGRADE_COPY;
  const none = { progress: null, primary: null, secondary: null };
  switch (state.stage) {
    case "active":
      return { ...none, body: fill(copy.done, { name: state.name }), primary: { label: copy.close, action: "close" } };
    case "stale":
      return { ...none, body: copy.stale, primary: running ? null : { label: copy.startOver, action: "restart" }, secondary: { label: copy.notNow, action: "close" } };
    case "cancelling":
      return { ...none, body: copy.interruptedCancel, primary: running ? null : { label: copy.finishCancel, action: "cancel" } };
    case "imported":
    case "forwarded":
      return running ? { ...none, body: copy.finishing } : { ...none, body: copy.finishBody, primary: { label: copy.finish, action: "advance" } };
    case "copying": {
      const cancel = { label: stopping ? copy.cancelling : copy.cancel, action: "cancel" as const, disabled: stopping };
      if (!running) return { ...none, body: copy.paused, primary: { label: copy.resume, action: "advance" }, secondary: cancel };
      const version = state.imported_version;
      return { ...none, body: version ? fill(copy.copyingVersion, { version, total: state.current_version }) : copy.copying, progress: { value: version ?? 0, max: state.current_version }, secondary: cancel };
    }
    default:
      if (running) return { ...none, body: copy.preparing };
      if (state.new_starts_enabled === false) return { ...none, body: copy.unavailable, secondary: { label: copy.notNow, action: "close" } };
      return { ...none, body: copy.intro, primary: { label: copy.upgrade, action: "advance" }, secondary: { label: copy.notNow, action: "close" } };
  }
}

/** The words for a refused step, by the platform's error code. */
export function artifactUpgradeErrorText(code: string | undefined): string {
  const copy = ARTIFACT_UPGRADE_COPY;
  if (code === "not_enabled") return copy.unavailable;
  if (code === "upgrade_one_way") return copy.oneWayError;
  if (code === "restricted_token" || code === "insufficient_scope" || code === "workspace_key" || code === "adoption_owner_required") return copy.ownerError;
  return copy.stoppedError;
}

const PASSING_CODES: readonly unknown[] = ["rate_limited", "unavailable", "upgrade_unavailable"];
const PAUSE_MS = 5_000;
const PAUSES = 18;

/**
 * Runs steps until the upgrade ends, needs a person, or `stopped` says to. Every step resumes from durable state, so a
 * failure simply ends the run; a rate limit or a brief outage only slows it, because a file with many versions can outrun the budget and a limited token also fails its sign-in check.
 */
export async function runArtifactUpgrade(advance: () => Promise<ArtifactUpgradeState>, onState: (state: ArtifactUpgradeState) => void, stopped: () => boolean, pause: (ms: number) => Promise<void> = ms => new Promise(resolve => setTimeout(resolve, ms))): Promise<ArtifactUpgradeState | null> {
  let last: ArtifactUpgradeState | null = null;
  let paused = 0;
  while (!stopped()) {
    try {
      last = await advance();
      paused = 0;
    } catch (cause) {
      if (!PASSING_CODES.includes((cause as { code?: string } | null)?.code) || ++paused > PAUSES) throw cause;
      await pause(PAUSE_MS);
      continue;
    }
    onState(last);
    if (last.stage === "active" || last.stage === "stale" || last.stage === "cancelling") break;
  }
  return last;
}

export function artifactUpgradeTitle(name: string): string {
  return fill(ARTIFACT_UPGRADE_COPY.title, { name });
}

export function artifactUpgradeNoticeBody(name: string): string {
  return fill(ARTIFACT_UPGRADE_COPY.noticeBody, { name });
}
