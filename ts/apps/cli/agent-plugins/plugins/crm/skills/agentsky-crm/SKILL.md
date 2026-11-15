---
name: agentsky-crm
description: "The workspace's own CRM, fed by your calls and WeChat chats."
---

# CRM (AgentSky)

Receives what Meetings and WeChat produce on your Mac and sends it to the CRM this workspace installed: each finished call note with someone outside the workspace or with a WeChat contact, and new messages from the WeChat chats you read. The CRM decides who each person is and what to keep. Nothing goes while it is off, while you are signed out or in Only on this Mac.

## Use it

- `crm_status` says where call notes go and whether that workspace installed a CRM.
- Send one call note with `crm_send_call_note`, taking its file from the Meetings plugin's `list_call_notes`. The CRM decides who was on it; unknown participants wait for the person to confirm.

## When a call fails

- "sky is not signed in": the person runs `sky auth login` once in a terminal.
- "The … relay did not get an answer from your Mac …" or "… timed out waiting for your Mac": the app on that Mac is closed, asleep or stuck; ask the person to open (or quit and reopen) it, then call again. Do not retry in a loop.
- "No Mac is online": AgentSky must be open on this Mac, signed in to the same account.
- "The Mac did not lend …: Authorize this reach …": the person allows local agents once in AgentSky › Settings › This Mac; say so and stop.
- "The Mac did not lend … (…)": AgentSky asked on the Mac and nobody approved yet; ask the person to answer there, then call again.
- "… plugin, which is off on this Mac": the person turns the plugin on in AgentSky › Plugins.
