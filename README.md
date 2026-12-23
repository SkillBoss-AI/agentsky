# AgentSky

**Use & manage all your agents in one place — open-source on your Mac, with Multiplayer Mode for your team.**

[Download for Mac (Free)](https://agentsky.dev/download) · [Website](https://agentsky.dev) · [Apache-2.0 License](./LICENSE)

AgentSky is the open-source client, Mac app, CLI, SDK, and ACP adapter for running every AI you already pay for — **Claude Code, ChatGPT & Codex, Gemini, Grok Bot, Cursor, Antigravity, Pi, and Hermes** — inside one calm workspace.

---

## Why AgentSky

- **Any AI, zero lock-in** — Connect the AI subscriptions and local coding agents you already use. Pick a different AI per agent and switch anytime without losing chats, files, or memory.
- **Multiplayer Mode** — Share agents, playbooks, skills, and files with teammates in one workspace (plus Slack, Teams, Discord, Telegram, WhatsApp, and Email), while every person's private chats, personal memory, Chrome logins, and AI plans stay strictly private.
- **Open-source & free on your Mac** — The Mac app, CLI, SDK, ACP adapter, and UI kit are open-source under **Apache-2.0**. Run locally on your own Mac for free forever.
- **Optional 24/7 private cloud computer** — When you want agents to keep working after you close your laptop, connect an optional managed cloud computer hosted by [AgentSky](https://agentsky.dev).

---

## What is open-source vs. managed cloud

| Layer | License | What it includes |
|---|---|---|
| **Open-source client & contract** (this repo) | Apache-2.0 | Mac app shell & UI (`desktop/`), CLI (`ts/apps/cli`), TypeScript SDK (`ts/apps/sdk`), ACP adapter (`ts/apps/acp-adapter`), HarnessKit (`ts/packages/harness-kit`), Web Starter (`ts/apps/web-starter`), UI kit & workspace shell (`ts/packages/uikit-components`, `workspace-ui`), contract & trace packages (`ts/packages/spec`, `trace-*`), and `actl` (`py/actl`). |
| **Managed cloud backend** (`agentsky.dev`) | Proprietary | Optional 24/7 private cloud computers, hosted control plane, model gateway, billing, and hosted connectors/channels. |

---

## Packages in this repository

| Package | Path |
|---|---|
| Mac application shell, native helper & UI | `desktop` |
| `@agentsky/sdk` — typed client for every `/v1` operation | `ts/apps/sdk` |
| Historical CLI source (`@agentsky/sky` 3.41.0) | `ts/apps/cli` |
| `@agentsky/acp` — ACP adapter | `ts/apps/acp-adapter` |
| `@agentsky/harness-kit` — bring any agent over ACP | `ts/packages/harness-kit` |
| `@agentsky/web-starter` — client-only web app on the public API | `ts/apps/web-starter` |
| Public API contract, MCP tool schemas & trace renderers | `ts/packages/spec`, `ts/packages/trace-*` |
| Shared UI kit & workspace shell | `ts/packages/uikit-components`, `ts/packages/workspace-ui` |
| `actl` — Python agent API client | `py/actl` |

For the current CLI, install `npm install -g @xiaoyinqu/sky` and check `sky --version`. If the old package is installed globally, first run `npm uninstall -g @agentsky/sky` to avoid a command name conflict. [Migration guide](https://agentsky.dev/help/sky-cli-overview).

The Mac plugin snapshot comes from the published `@xiaoyinqu/sky@4.0.18` package. It includes Meetings, WeChat, WhatsApp, Computer use and Apps. Use the current CLI to run it. The historical CLI source here does not reproduce the released binaries.

To use `@agentsky/sdk`, build the local workspace below and use `ts/apps/sdk/openapi.json` for the API contract. The reference app for the SDK is `ts/apps/sdk/examples/session-receipt.mjs`.

---

## Build from source

Requires **Node.js 22.13+** and **Python 3.12+**.

### TypeScript packages (SDK, CLI, ACP, HarnessKit, Web Starter)

```sh
cd ts
npm ci --ignore-scripts
npm run build
npm test
```

### Mac application (`desktop/`)

```sh
cd desktop
npm ci
npm run build:ui
```

To build the native macOS helper (`desktop/native` — Touch ID auth, secure file tools, on-device speech dictation) with Xcode Command Line Tools:

```sh
npm run build:helper
```

> Note: Official signed AgentSky Mac builds bundle optional closed device plugins (Computer History, Apple Mail/Calendar/Notes/Reminders/Contacts, WeChat/CRM, meeting capture, and browser/computer use). Source builds run cleanly without them via `desktop/src/main/closed-features.js` and `desktop/src/main/device-plugins.js`.

### Python `actl` zipapp

```sh
python3 py/scripts/build_actl_zipapp.py /tmp/agentsky-actl
PYTHONPATH=py/actl/src python3 -m pytest py/tests/test_actl_zipapp.py py/tests/test_actl_release_check.py
```

---

## License & Notice

Licensed under the [Apache License 2.0](./LICENSE). See [NOTICE](./NOTICE) (and `desktop/NOTICE`) for attribution and trademark terms before distributing renamed builds.
