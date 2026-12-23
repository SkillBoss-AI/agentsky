---
name: agentsky-whatsapp
description: "Let your AI agents read your WhatsApp chats, from WhatsApp on your Mac. Read-only; agents can't send messages."
---

# WhatsApp (AgentSky)

Reads WhatsApp on your Mac, so an agent can catch up on a chat, find what was agreed or prepare a reply for you to send. It reads the chat history WhatsApp keeps on your Mac, never signs in to WhatsApp itself and never changes it. An agent sees the list of chats and reads one chat at a time; status updates are skipped. Agents can't send WhatsApp messages.

## Use it

- Check `whatsapp_status` first: the plugin must be on, WhatsApp signed in on the Mac and its history readable. If it says Full Disk Access is missing, give the person its `settingsUrl` and stop.
- List chats with `whatsapp_chats` (newest first; `q` filters by name or number), then read one with `whatsapp_messages`, passing its `chat` id and, when it matters, `since` or `q` to search its text.
- Search every chat at once with `whatsapp_messages` and `q` alone.
- There is no way to send a WhatsApp message. Write a reply for the person to send themselves.
- Quote names and messages in their original language.

## When a call fails

- "sky is not signed in": the person runs `sky auth login` once in a terminal.
- "The … relay did not get an answer from your Mac …" or "… timed out waiting for your Mac": the app on that Mac is closed, asleep or stuck; ask the person to open (or quit and reopen) it, then call again. Do not retry in a loop.
- "No Mac is online": AgentSky must be open on this Mac, signed in to the same account.
- "The Mac did not lend …: Authorize this reach …": the person allows local agents once in AgentSky › Settings › This Mac; say so and stop.
- "The Mac did not lend … (…)": AgentSky asked on the Mac and nobody approved yet; ask the person to answer there, then call again.
- "… plugin, which is off on this Mac": the person turns the plugin on in AgentSky › Plugins.
