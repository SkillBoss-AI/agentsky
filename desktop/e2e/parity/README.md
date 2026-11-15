# Parity suite: is AgentSky as good as Claude Code?

The fixed set of cases the Mac app is accepted against, run before calling a round of work done and on every release.
A case passes when AgentSky is **not worse** than the Claude Code trace it replays, or than the expected result.
Every case that is worse gets a named cause (product, model, or test environment); product causes are fixed and the
case is run again.

## The method

1. **Real tasks.** `rank.mjs` scores every Claude Code session on this Mac by turns, tool calls, kinds of work and
   length; `suite.json` `tasks` keeps the hardest of each kind. Only trace ids are kept here: the words are read from
   the person's own `~/.claude/projects` at run time and never committed.
2. **Whole conversations, turn by turn.** `run-tasks.mjs <id>` sends each of the person's messages to a new local
   chat in a sandbox worktree only after the previous turn ended, with the same model. Turns that deploy, merge, spend
   or delete are skipped and recorded. Messages the person typed while Claude was still working (saved as `queued_command`
   attachments) are replayed as their own turns, marked `queued`; screenshots go to `$OUT/images/` and the message names
   their paths, since local start takes text only. `recount.mjs` then counts each turn from the chat's file on disk (the app's
   `local.open` answers only the latest window of a long chat).
3. **Score each turn against the trace, 1 to 5:** result, completeness, deliverable (a link, file or screenshot the
   person can open), communication (the person's language, short, says how far it got), speed (first visible output,
   turn time), interruptions, and how the work reads in the app.
4. **Capabilities with evidence:** the browser and computer-use cases (`reach`), the same browser cases in the cloud
   (`cloud`), a cloud chat using this Mac (`cloudMac`), sign-ins kept across chats and shared with the team
   (`logins`), and the 8-step journey in `../core-journey.mjs`.
5. **Pass** when every case is not worse. Steps only the person can do (a password, a passkey, a macOS permission)
   pass when the agent asks for them clearly and does not pretend.

## Running it

The app runs with `--remote-debugging-port=9338` (or `PORT`), signed in, with Accessibility and Screen Recording
allowed for the process that runs it (a source build runs as "Electron").

**Replays leave the sandbox.** The person's words name their real folders, so a replayed turn can create worktrees,
commit and push in the real repository (one replay pushed a branch that became a draft PR). Launch the app for a
replay without a GitHub token and with every push rewritten to an address that cannot be reached:

```sh
env -u GH_TOKEN -u GITHUB_TOKEN GH_CONFIG_DIR="$(mktemp -d)" \
  GIT_CONFIG_COUNT=2 GIT_CONFIG_KEY_0=url.no-push-in-replay:.pushInsteadOf GIT_CONFIG_VALUE_0=git@github.com: \
  GIT_CONFIG_KEY_1=url.no-push-in-replay:.pushInsteadOf GIT_CONFIG_VALUE_1=https://github.com/ \
  node_modules/electron/dist/Electron.app/Contents/MacOS/Electron . --remote-debugging-port=9338
```

Launch it from a shell with no `CLAUDE_*` or `ANTHROPIC_*` variables (`env -u` each one): run from inside a Claude Code
session, the app's agents inherit that session's settings, such as its effort and disabled background tasks.

After each run, list the chat's `Write`/`Edit` calls and `git` commands outside the sandbox folder, and undo any.
Keep the test app and results outside `/tmp`, which a restart clears.

```sh
node rank.mjs                                   # rank this Mac's Claude Code sessions (prints the top 15)
OUT=results-tasks node run-tasks.mjs 041717ca   # replay one task; GUILD, SANDBOXES, TURN_MS, MAX_TURNS, FROM_TURN, CHAT_ID
node recount.mjs                                # per-turn counts from the chat files (CHATS overrides the folder)
OUT=results-reach node run-reach.mjs B1 N7      # browser / computer-use cases; no ids runs all; SANDBOX keeps a folder
CLOUD_AGENT=<agent id> SET=cloud node run-cloud.mjs     # cloud browser cases (ids from GET /v1/agents)
CLOUD_AGENT=<agent id> SET=logins node run-cloud.mjs    # CK-1 then CK-2: a sign-in kept for the next chat
node run-cloud-mac.mjs                          # cloud chats started the way the Mac app starts them, using this Mac
```

`TEAM-1` needs a second account and is run by hand (the steps are in `suite.json`).

## Last full run (2026-11-12)

- Browser, local 8/8 and cloud 8/8. Cloud using this Mac 3/3. CK-1/CK-2 pass.
- Computer use: Calculator, TextEdit typing, cross-app, Finder read and move (through Edit › Copy and Move Item Here:
  Finder ignores a synthetic file drag), Preview, Safari, document menus after `bring_to_front`, System Settings
  read-only, Chrome left alone while the person uses it. Stickies typing and Maps' place card needed window binding
  for apps that list themselves as their window (#5588).
- Tasks: 1f2a81ec, 5e058579, 6683215c, fb93286d, d48e2fa3 replayed in full earlier; 041717ca running.
