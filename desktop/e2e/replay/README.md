# Replay: real Claude Code and Codex tasks in AgentSky

Replays the first turn of real local tasks in the AgentSky Mac app and in the cloud, and puts each beside the original
Claude Code or Codex trace: how soon the first step shows, how long the turn takes, which capabilities it used, whether
what it made reaches the person as a result the panel opens, and how the chat looks.

Cases come from the traces on the machine that runs it (`~/.claude/projects`, `~/.codex/sessions`) and never enter
the repository: they hold the person's own words.

```bash
cd desktop/e2e/replay
node select.mjs                              # writes cases.json: a few tasks per capability, outward actions left out
# pick the cases to run into suite.json (an array from cases.json)
node run-local.mjs suite.json                # the app runs from source with --remote-debugging-port=9338
CLOUD_AGENT=agent_… node run-cloud.mjs suite.json
node report.mjs suite.json results-local     # report.html
```

- `run-local.mjs` drives the app over CDP (`window.agentsky.local.start/open/stop`), three chats at a time, each in its
  own sandbox folder holding a detached worktree of this repository whose push URL is blocked for that worktree only.
  It stops a turn after `LIMIT_MS` (10 minutes) and saves the chat's screenshot.
- `run-cloud.mjs` creates a cloud session per case through `POST /v1/sessions` with the signed-in Mac's token; pass a
  Claude Code agent with no Mac reach as `CLOUD_AGENT`.
- Tasks that push, deploy, publish, send or delete are left out by `select.mjs`. Agents still run with the chat's
  permission mode, so read what you put in `suite.json`.
