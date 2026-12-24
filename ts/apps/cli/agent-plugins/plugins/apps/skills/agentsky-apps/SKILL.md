---
name: agentsky-apps
description: "Let your agents read and add to Messages, Mail, Calendar, Contacts, Notes and Reminders on your Mac, and send an iMessage or an email as you once you press Send."
---

# Mac apps (AgentSky)

Agents can list, search and read your Messages, inbox, calendar, contacts, notes and reminders on your Mac, save a draft email, and add a calendar event, a note or a reminder. They can send an iMessage through Messages or an email through Mail as you: your Mac shows the recipient and the whole message, and nothing is sent until you press Send, unless you chose that later messages to that person won't ask. Each app asks you once before its first read, unless your own agent uses your Mac defaults; every addition shows you its content first. Agents can also keep break reminders on this Mac, such as drinking water or resting your eyes. Block any app in Settings › This Mac.

## Use it

- List, search or read an app's items with `list_<app>`, `search_<app>` and `read_<app>` (mail, calendar, contacts, notes, reminders, messages). Calendar lists and searches need an ISO `start` and `end`, at most 31 days apart.
- Messages: `list_messages` lists conversations, `read_messages` reads one by its id, `search_messages` searches text. If it says Full Disk Access is missing, give the person its `settingsUrl` and stop.
- Add with `draft_mail`, `create_calendar_event`, `create_note` or `create_reminder`. The person sees the complete content and approves it on the Mac unless their own defaults allow it.
- Send as the person with `send_imessage` (one phone number with country code, or an Apple Account email) or `send_mail` (to, cc, title, body). The Mac shows the person the recipient and the whole message; it goes only when they press Send. Write the final text first; never send to anyone the person did not name.
- `send_mail` answers `in_outbox` (Mail sends it when back online), `opened_in_mail` (the person presses Send in Mail), `mail_not_set_up` (the Mac showed the person how to allow sending; ask again after) or `no_mail_account`. Say which.
- An app the person blocked in Settings › This Mac answers with a refusal; say so and do not retry in a loop.

## When a call fails

- "sky is not signed in": the person runs `sky auth login` once in a terminal.
- "The … relay did not get an answer from your Mac …" or "… timed out waiting for your Mac": the app on that Mac is closed, asleep or stuck; ask the person to open (or quit and reopen) it, then call again. Do not retry in a loop.
- "No Mac is online": AgentSky must be open on this Mac, signed in to the same account.
- "The Mac did not lend …: Authorize this reach …": the person allows local agents once in AgentSky › Settings › This Mac; say so and stop.
- "The Mac did not lend … (…)": AgentSky asked on the Mac and nobody approved yet; ask the person to answer there, then call again.
- "… plugin, which is off on this Mac": the person turns the plugin on in AgentSky › Plugins.
