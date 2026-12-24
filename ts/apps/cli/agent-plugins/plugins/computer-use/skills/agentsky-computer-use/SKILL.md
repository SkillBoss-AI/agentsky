---
name: agentsky-computer-use
description: "Let AI agents use the apps on your Mac in the background, without taking your pointer. Uses your account’s Mac permissions; Esc stops them."
---

# Computer use (AgentSky)

Every new chat can use your Mac's apps when its task needs them, in AgentSky Mac and in the Claude Code and Codex chats it runs on your Mac. Agents read an app's window through macOS Accessibility and a screenshot, so they can read a page in Chrome or a thread in Slack, then click, type and scroll in the background without moving your pointer. Verified owner requests use your Mac defaults unless explicitly limited; a bar shows while an agent works, and Esc stops it.

## Use it

- Start with `get_screen_state` or `list_apps`, then `get_app_state` for the app you need: it returns the window's elements and a screenshot.
- Act with `click`, `type_text`, `press_key`, `scroll`, `set_value` and `menu` on the elements `get_app_state` returned; read the state again after each change.
- Use verified owner defaults without requesting another workspace or app approval. Explicit limits still apply; Esc stops you. Do not work around a refusal.
- Stay strictly in the background so you do not disturb the person's active window. Read-only inspection (`get_screen_state`, `get_app_state`, `list_apps`) and background-capable AX actions (`click` by `element_index`, `set_value`, `scroll`, `type_text`, `press_key`, app-level `menu`) all run silently in the background — NEVER call `bring_to_front` proactively before trying background AX actions. Only use `delivery: direct` or `bring_to_front` as a last resort when a background action specifically fails because the app must be frontmost. Never type passwords or payment details.
- type_text accepts strategy: auto, pasteboard, unicodeEvent or accessibility. Explicit strategies disable fallback for diagnosis. A confirmed input receipt only reports field readback or an observation change: inspect actual search results or the intended app response before claiming success.

## When a call fails

- "sky is not signed in": the person runs `sky auth login` once in a terminal.
- "The … relay did not get an answer from your Mac …" or "… timed out waiting for your Mac": the app on that Mac is closed, asleep or stuck; ask the person to open (or quit and reopen) it, then call again. Do not retry in a loop.
- "No Mac is online": AgentSky must be open on this Mac, signed in to the same account.
- "The Mac did not lend …: Authorize this reach …": the person allows local agents once in AgentSky › Settings › This Mac; say so and stop.
- "The Mac did not lend … (…)": AgentSky asked on the Mac and nobody approved yet; ask the person to answer there, then call again.
- "… plugin, which is off on this Mac": the person turns the plugin on in AgentSky › Plugins.
