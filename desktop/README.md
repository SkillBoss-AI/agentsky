# AgentSky for Mac

A desktop app for AgentSky, built with Electron. Its interface ships inside
the app and it talks to the platform through the public API as you; it is not
a window onto the website.

- **Chats.** The sidebar lists your chats, the same ones the web shows. ⌘N
  opens a composer: pick the agent, its model and how hard it thinks, type,
  and the first message starts the chat. Each chat has its own computer in the
  cloud.
- **Free on this Mac, synced to your workspace.** Claude Code and Codex run on
  this Mac on your own plan, and every session they record — from this app or
  from Terminal — shows up in your AgentSky workspace as it happens, at no cost.
  Settings › This Mac turns it off or narrows it. With no cloud credit left, a
  new chat runs here instead and the app offers credits.
- **Computer.** The monitor button shows a chat's status and what its agent
  has done in the conversation.
- **Windows and Dock.** File › New Window (⌘⇧N) opens an independent window;
  a chat's menu offers Open in New Window. The Dock menu starts a chat, opens
  Quick Ask, or returns to a recent or running chat. Its progress indicator
  stays on while listed agents work. Drop files onto the Dock icon to stage
  them in a new chat; sending remains your choice.
- **Shortcuts and Spotlight.** `agentsky://new?prompt=Hello%20AgentSky` opens
  a new chat with a draft; `agentsky://chats/<chat-id>` and
  `agentsky://sessions/<session-id>` open an existing conversation;
  `agentsky://agents`, `plugins`, `skills`, `files`, `settings` and
  `settings/<section>` open that place. In macOS
  Shortcuts, name a shortcut “Ask AgentSky”, add Ask for Input, URL Encode,
  then Open URLs with `agentsky://new?prompt=` followed by the encoded input.
  Run that shortcut from Spotlight or bind a keyboard shortcut. These URLs
  never submit a message automatically. The signed app registers the scheme;
  a source run leaves the installed app's association alone.
- **Sensitive actions.** Allowing a cloud agent this Mac's apps and files,
  approving a local command that controls the Mac, and importing or moving
  stored secrets require device authentication after consent. Touch ID is used
  when available; otherwise macOS offers the device-owner login-password
  prompt. Cancelling or failed authentication keeps the action denied.
- **Quick Ask.** ⌥Space from any app brings up a small floating bar: type a
  message, press Return, and the app opens a new chat with it in the composer.
  Escape or a click elsewhere puts it away.
- **Notifications.** When an agent replies while you are elsewhere, macOS
  tells you, and clicking the notification opens that chat.
- **Dictation on this Mac.** The composer's microphone button runs Apple's
  speech recogniser, on-device when the language is installed.
- **Sign-in through your browser.** One Authorize click in the browser signs
  the app in; the key it receives is kept in a file only you can read.
- A menu bar item and ⌘⇧A bring the window back.
- A packaged, signed build updates itself from
  `agentsky.dev/downloads/mac` and installs on quit.

The app is a client of the public API. The endpoints it calls are listed in
[docs/api.md](docs/api.md).

## Running it

```bash
cd desktop
npm install
npm start
```

`npm start` builds the interface and compiles the native helper first, so
Xcode Command Line Tools are required.

The interface is a package of its own, `@agentsky/desktop-ui` in [ui/](ui/):
the pages, modules and styles under `ui/src/`, built by `ui/scripts/build.js`
into `ui/dist/`, which the main process serves to the windows. In this
repository the shell depends on it as the `ui` npm workspace, so `npm install`
here installs both and links `node_modules/@agentsky/desktop-ui` to `ui/`.
While working on the interface, run `npm run watch --workspace ui` and reload
the window (View ▸ Reload in a source run); `npm start`, `pack`, `dist` and
`test` build it once. The shell and the interface meet at the bridge the
preloads expose, frozen in [docs/shell-contract.md](docs/shell-contract.md)
with a version both sides declare (`SHELL_CONTRACT` in
`src/main/ui-package.js`, `agentsky.shellContract` in `ui/package.json`); the
shell refuses an interface built for another version. That page holds the
rules and is written by hand; the inventory of every call, event and payload is
generated from the preloads and handlers by `node scripts/shell-contract.js`
into `docs/generated/shell-calls.md`, which git ignores, so two changes that
each add a call never leave a merge of both with a stale committed copy.

Once the interface is published, the shell will depend on a pinned version
instead: replace the `workspaces` entry in
`package.json` with the published version in `"@agentsky/desktop-ui"` (the interface version is independent of the signed app version, and the shell always pins it exactly), and the scripts
`--workspace ui` steps go away with them. The shell's code and tests resolve
the package the same way either way.

This directory builds on its own: everything the app ships is committed here,
and `npm install`, `npm test`, `npm start`, `npm run pack` and `npm run dist`
need nothing outside it.

Colours, icons, logos, the preview picker and the
artifact editors are generated from the web app's source, so the Mac and the
web share one palette, one icon set and one editor. When this directory sits
beside the web app's source (`../ts`), `npm run sync:web` regenerates
`ui/src/styles/web-tokens.css`, `web-accents.mjs`, `web-icons.mjs`,
`web-logos.mjs` with `ui/src/assets/web/` (the interface's,
from `ui/scripts/`) and `src/main/web-picker.js` (the shell's, from
`scripts/sync-web-picker.js`); `start`, `pack` and `dist` run it first, and
`npm test` fails when any of them is stale. `cd ui/editors && npm install &&
npm run build` regenerates `ui/src/editors/` (the Tiptap Markdown
extensions, the Word editor and the page-editing document) and `node makers.js`
there regenerates `web-makers.mjs` with `ui/src/assets/makers/`; `npm
test` fails when those are stale once `ui/editors/` has its `node_modules`.
Change a colour, an icon or a logo on the web, never in the generated files.

Without the web app's source beside it, every sync script and the editors
build say so and keep the committed files, and the staleness tests skip.

`AGENTSKY_API_BASE=http://localhost:3000/api/v1 AGENTSKY_CONSOLE_BASE=http://localhost:3000 npm start`
points the app at a local platform; only loopback origins are accepted.

## Looking at the interface without the app

`npm run preview --workspace ui` builds `ui/dist` in dev mode, serves it on `127.0.0.1:27614` with a stand-in
for the Electron preload (`ui/scripts/preview.mjs`) and opens `http://127.0.0.1:27614/scenarios`, a list of every
scenario: every bridge call answers from the scenario's fixtures (`ui/scripts/preview-scenarios.mjs`), and the
renderer is the real bundle. Open a scenario in light and dark (the renderer follows the browser's scheme) for the
screenshots a PR's verification section asks for; scenarios are `fresh-local`, `fresh-cloud`, `open-local`,
`open-cloud`, `experience`, `catalog-loading`, `catalog-error`, `lift-fail`, `local-result` (a chat on this Mac whose turn delivered a video), `upload-in-flight` (a picked file still uploading) and `status-board`, and bridge calls are recorded on
`window.__calls`. `-- --no-build` serves the dist already built; `-- --no-open` leaves the browser alone. Tests that
need the renderer rendered for real use the same fixtures and stand-in (`ui/test/support/bridge-stub.js`) with
`happy-dom` and the module loader in `ui/test/support/renderer-loader.mjs`; `ui/test/composer-render.test.js`
mounts the real new chat and open chat per scenario and is the pattern.

## Building

```bash
npm run pack   # dist/mac-arm64/AgentSky Local.app, unsigned
npm run dist   # DMGs for arm64 and x64 in dist/
npm test       # builds the interface, then node --test in ui/ and here
```

`npm run test:core` is the local core suite: the shell tests for the everyday
journeys, grouped in `test/core-suite.json` (sign-in, chat and composer, local
Claude Code and Codex, their recorded traces, sync and continuity, lending this
Mac, settings and plugins, the shell). It needs no install, helper, Electron,
macOS or network, so it runs anywhere in about half a minute;
`node scripts/core-suite.js traces` runs one group and `--list` names the files.
Its `traces` group reads the corpus in `test/fixtures/traces/`: recorded Codex
rollouts and Claude Code transcripts, one per receipt (completed, several turns,
cancelled, failed after retries, a recovered stream error, no receipt, Chinese
text, a torn record, a failed tool, a subagent, an API error), each checked
against `expected.json` whole, while it grows and through discovery. A new
recorded shape is a new file there with its expectation. `npm test` stays the
whole suite and `e2e/core-journey.mjs` the release gate against a running app.

A local build is unsigned and not notarized, so Gatekeeper warns on other
machines and the updater stays quiet. It is a different app to macOS: bundle id
`dev.agentsky.desktop.local`, named AgentSky Local, with its own data directory
(`AgentSky QA/<version>`). Its automatic updater stays off and its profile has
a separate single-instance lock. A separate profile does not isolate all macOS
permissions or shared integrations: startup installs Chrome native messaging
hosts under Application Support, and call notes start recording unless turned
off in the profile settings. A source run (`npm start`) keeps its data in
`AgentSky Dev`. Only `npm run dist` and the signing
repository's release build use the production id `dev.agentsky.desktop`. Packaging also sets the binary's fuses
(`electronFuses` in `electron-builder.yml`): the packaged binary will not run
as Node (`ELECTRON_RUN_AS_NODE`), ignores `NODE_OPTIONS` and `--inspect`, and
loads the app only from `app.asar`, whose hash it checks. Nothing in the app
needs those switches: the setup command runs through Electron's utility
process and Claude Code's key helper is a shell `printf`. Read them back
from a build with `npx @electron/fuses read --app "dist/mac-arm64/AgentSky Local.app"`.
A source run (`npm start`) keeps Electron’s development switches, including
`--inspect`. Its preparation script adds missing permission descriptions to the
dependency’s Electron.app and ad-hoc signs that bundle when needed; use a
dedicated copy when another app shares that dependency. Signed releases reuse the existing Tycoon
Desktop signing and R2 infrastructure in `SkillBoss-AI/tyny-desktop`.
The source remains `desktop/` in this repository; do not edit its generated
`agentsky/` copy in the signing repository.

After merging a desktop change and increasing this package's version, run
`tyny-desktop/scripts/sync-agentsky.sh <source-checkout> <merged-commit> desktop` in an
isolated checkout of `tyny-desktop`, then merge the generated copy and its
`agentsky/SOURCE` receipt. The scheduled
`.github/workflows/release-agentsky.yml` batches pending source changes after its
quiet window and platform-serving checks; an explicit workflow dispatch can
request an earlier release through the same platform checks. It builds both architectures,
signs and notarizes the app and DMGs, verifies Gatekeeper, and publishes the
ZIPs, DMGs and update feed. The edge worker serves them at `agentsky.dev/downloads/mac/`; the
objects stay under `downloads.tycoon.cool/agentsky/mac/`, which copies built before the move
still read for updates, so that host stays up.

Downloads: [Apple silicon](https://agentsky.dev/downloads/mac/AgentSky-latest-arm64.dmg)
and [Intel](https://agentsky.dev/downloads/mac/AgentSky-latest-x64.dmg).

## Layout

```
native/main.swift            speech recognition and the permission states behind it
resources/                   app icon and the hardened-runtime entitlements
src/main/index.js            windows, menus, and the handlers behind the bridge
src/main/app-protocol.js     serves the interface package's dist/ to the windows
src/main/ui-package.js       finds that package and checks its contract version
src/main/login.js            sign-in through the default browser
src/main/auth-store.js       the account key, in a file only the user can read
src/main/api.js              the platform API client and live-stream reader
src/main/session-streams.js  one live stream per open task, with retry
src/main/quick-ask.js        the Quick Ask panel
src/main/dictation.js        runs the helper for one take
src/main/notifications.js    native notifications, dock badge and bounce
src/main/updates.js          electron-updater wiring for packaged builds
src/main/install-location.js moves a copy into Applications and offers the Dock
src/preload.js               the main window's bridge to the main process
src/preload-quick-ask.js     the Quick Ask bridge
docs/shell-contract.md       the rules for what the interface may reach in the shell (hand-written)
scripts/shell-contract.js    generates the call inventory (docs/generated/, not committed)
ui/                          the interface package, @agentsky/desktop-ui (its own README)
test/                        node --test suites for the shell; the interface's are in ui/test
```
