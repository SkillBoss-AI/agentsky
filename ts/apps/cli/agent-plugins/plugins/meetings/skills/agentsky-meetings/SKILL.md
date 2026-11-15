---
name: agentsky-meetings
description: "AI meeting notes for every call you take on your Mac, from WeChat and Zoom to Lark and Teams: transcribed on your Mac, named from your calendar."
---

# Meetings (AgentSky)

Meetings notices a call in WeChat, Tencent Meeting, Zoom, Lark, Feishu, Teams, Chrome or Safari, records both sides and transcribes it on your Mac. Each call becomes one note with a summary and action items, named from your Google or Outlook calendar or your Mac's own Calendar (where a Lark calendar can be synced) and shared with your workspace as a document, where the workspace's other plugins can pick it up. For meetings you take elsewhere, a recorder can join Zoom, Meet and Teams as “AgentSky Notetaker”. In Zoom it also records the call window, what you share and what you do in it, kept closed at the end of the note; in Lark and Feishu it records the meeting window, not yet what you share. Each recording is deleted from your Mac once its call is transcribed, unless you keep recordings for 30 days; notes are kept. The menu bar shows ● Notes while a call is recorded.

## Use it

- Find the call with `list_call_notes` (its `q` searches note text, participants, times and topics).
- Read it with `read_call_note`, or `read_call_note_facts` for the calendar meeting, attendees, transcript by side and summary.
- To change a note, pass the complete new text with the SHA-256 `read_call_note` returned to `save_call_note`; on a conflict, read it again.
- During a call the machine-written part of the note changes every few seconds, so `save_call_note` conflicts. Change the person's own notes with `read_own_call_note` and `save_own_call_note` instead; it leaves the call's part alone.
- `name_call_note` records who a call was with when the note could not tell.
- `publish_call_note` shares it as the workspace's Library document; `run_call_follow_up` runs the person's chosen follow-up agent on it.
- Delete a note (`delete_call_note`) only when the person asks for it: it cannot be undone.
- For meetings away from your Mac, a recorder can join the video meetings on the person's calendars. Read it with `read_meeting_auto_join` or `sky meetings auto-join`. It records video, audio and a transcript, everyone in the call sees it and is told in the chat, and the workspace pays for each recording, so tell the person this and have their go-ahead before `set_meeting_auto_join`. `cancel_meeting_recorder` withdraws one recorder.

## When a call fails

- "sky is not signed in": the person runs `sky auth login` once in a terminal.
- "The … relay did not get an answer from your Mac …" or "… timed out waiting for your Mac": the app on that Mac is closed, asleep or stuck; ask the person to open (or quit and reopen) it, then call again. Do not retry in a loop.
- "No Mac is online": AgentSky must be open on this Mac, signed in to the same account.
- "The Mac did not lend …: Authorize this reach …": the person allows local agents once in AgentSky › Settings › This Mac; say so and stop.
- "The Mac did not lend … (…)": AgentSky asked on the Mac and nobody approved yet; ask the person to answer there, then call again.
- "… plugin, which is off on this Mac": the person turns the plugin on in AgentSky › Plugins.
