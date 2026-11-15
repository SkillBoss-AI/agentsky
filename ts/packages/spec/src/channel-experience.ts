/** The chat behaviors `CHANNEL_EXPERIENCE` can turn on one by one. */
export type ChannelExperience = "ack" | "footer" | "filelink" | "typing" | "working" | "unconnected" | "context" | "dm" | "names" | "connect" | "resend" | "routines" | "mailtext" | "mailnotice" | "recovery" | "command" | "workingwide" | "multiplayer" | "optout";

/**
 * Whether a chat behavior is on: `CHANNEL_EXPERIENCE` is a comma-separated list of names, or `1` / `all`
 * for every one. Unset leaves every chat as it was.
 */
export function channelExperienceOn(feature: ChannelExperience, env: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env): boolean {
  const value = (env.CHANNEL_EXPERIENCE ?? "").trim().toLowerCase();
  if (value === "1" || value === "all") return true;
  return value.split(",").map((name) => name.trim()).includes(feature);
}
