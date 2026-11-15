// Reply posting: buzz-acp never forwards the ACP response text to the channel
// — the agent is expected to post via the buzz CLI itself. The cloud pod has
// no buzz CLI or Nostr key, so the adapter does the posting locally (buzz-acp
// injects BUZZ_RELAY_URL/BUZZ_PRIVATE_KEY into this process's env).
import { execFile } from "node:child_process";
import { log } from "./config.js";

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

/** Pull the target channel UUID out of buzz-acp's layered prompt — it lives
 *  in the [Context] section ("Use the channel UUID from [Context]"). */
export function extractChannelId(prompt: string): string | null {
  const context = prompt.match(/\[(?:Context|Thread Context|Conversation Context)\][^[]*/gi);
  for (const section of context ?? []) {
    const match = section.match(UUID);
    if (match) return match[0];
  }
  const line = prompt.split(/\r?\n/).find((l) => /channel/i.test(l) && UUID.test(l));
  return line?.match(UUID)?.[0] ?? null;
}

export function postReply(bin: string, channelId: string, content: string): Promise<void> {
  return new Promise((resolve) => {
    execFile(
      bin,
      ["messages", "send", "--channel", channelId, "--content", content],
      { timeout: 30_000, env: process.env },
      (error, _stdout, stderr) => {
        if (error) {
          log(`buzz reply post failed (channel ${channelId}): ${error.message} ${stderr ?? ""}`);
        }
        resolve();
      },
    );
  });
}
