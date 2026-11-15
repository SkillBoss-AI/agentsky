---
name: agentsky-wechat
description: "Let your AI agents read the WeChat chats you choose, from WeChat on your Mac. Uses your Mac permissions; agents can't send messages."
---

# WeChat (AgentSky)

Reads WeChat on your Mac, so an agent can catch up on a chat, find what was agreed or prepare a reply for you to send. Once it is on, every chat can be read except the ones you turn off and official accounts. An agent sees the list of chats; verified owner reads use your Mac defaults unless explicitly limited. Agents can't send WeChat messages. History starts 30 days back. A plugin of your workspace that reads new messages, such as its own CRM, gets them as they arrive.

## Use it

- Check `wechat_status` first: the reader must be on and signed in on the Mac.
- List what can be read with `wechat_chats`, then read one chat with `wechat_messages`, passing its id, table or name and, when it matters, `since`.
- Verified owner requests use existing Mac defaults without another read approval. Honor explicit limits; if a read is declined, do not retry in a loop.
- There is no way to send a WeChat message. Write a reply for the person to send themselves.
- Quote names and messages in their original language.

## When a call fails

- "sky is not signed in": the person runs `sky auth login` once in a terminal.
- "The … relay did not get an answer from your Mac …" or "… timed out waiting for your Mac": the app on that Mac is closed, asleep or stuck; ask the person to open (or quit and reopen) it, then call again. Do not retry in a loop.
- "No Mac is online": AgentSky must be open on this Mac, signed in to the same account.
- "The Mac did not lend …: Authorize this reach …": the person allows local agents once in AgentSky › Settings › This Mac; say so and stop.
- "The Mac did not lend … (…)": AgentSky asked on the Mac and nobody approved yet; ask the person to answer there, then call again.
- "… plugin, which is off on this Mac": the person turns the plugin on in AgentSky › Plugins.
