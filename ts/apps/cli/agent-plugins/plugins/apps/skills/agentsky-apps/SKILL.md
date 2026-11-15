---
name: agentsky-apps
description: "Let your agents read and add to Mail, Calendar, Contacts, Notes and Reminders on your Mac. Mail is drafts only: agents never send."
---

# Mac apps (AgentSky)

Agents can list, search and read your inbox, calendar, contacts, notes and reminders on your Mac, save a draft email, and add a calendar event, a note or a reminder. Each app asks you once before its first read, unless your own agent uses your Mac defaults; every addition shows you its content first. Mail is never sent. Agents can also keep break reminders on this Mac, such as drinking water or resting your eyes. Block any app in Settings › This Mac.

## Use it

- List, search or read an app's items with `list_<app>`, `search_<app>` and `read_<app>` (mail, calendar, contacts, notes, reminders). Calendar lists and searches need an ISO `start` and `end`, at most 31 days apart.
- Add with `draft_mail`, `create_calendar_event`, `create_note` or `create_reminder`. The person sees the complete content and approves it on the Mac unless their own defaults allow it.
- Mail is drafts only: there is no way to send. Tell the person the draft is in Mail for them to send.
- An app the person blocked in Settings › This Mac answers with a refusal; say so and do not retry in a loop.

## When a call fails

- "sky is not signed in": the person runs `sky auth login` once in a terminal.
- "The … relay did not get an answer from your Mac …" or "… timed out waiting for your Mac": the app on that Mac is closed, asleep or stuck; ask the person to open (or quit and reopen) it, then call again. Do not retry in a loop.
- "No Mac is online": AgentSky must be open on this Mac, signed in to the same account.
- "The Mac did not lend …: Authorize this reach …": the person allows local agents once in AgentSky › Settings › This Mac; say so and stop.
- "The Mac did not lend … (…)": AgentSky asked on the Mac and nobody approved yet; ask the person to answer there, then call again.
- "… plugin, which is off on this Mac": the person turns the plugin on in AgentSky › Plugins.
