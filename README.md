# AgentSky open source

The Apache-2.0-licensed frontends and API contract of [AgentSky](https://agentsky.dev): the
SDK, CLI, ACP adapter, HarnessKit, `actl`, shared interface components and the Mac application's shell and interface.
They call only the public API (`/v1` and MCP). Everything behind it is a hosted service used
through that API: sandboxes and the agent runtime, the model gateway, billing, Memory, Storage,
browsers, channels, plugins and connectors.

| Package | Path |
|---|---|
| `@agentsky/sdk`: typed client for every `/v1` operation | `ts/apps/sdk` |
| `@agentsky/sky`: the CLI | `ts/apps/cli` |
| `@agentsky/acp`: ACP adapter | `ts/apps/acp-adapter` |
| `@agentsky/harness-kit`: bring your own agent over ACP | `ts/packages/harness-kit` |
| `@agentsky/web-starter`: a client-only web app on the public API, to fork and host | `ts/apps/web-starter` |
| The contract (operation table, MCP tool schemas, plugin manifest format), trace store and renderers | `ts/packages/spec`, `trace-*` |
| Interface components and the workspace shell | `ts/packages/uikit-components`, `workspace-ui` |
| `actl`, the agent's API client | `py/actl` |
| Mac application shell and interface | `desktop` |

Build your own workspace: install `@agentsky/sdk`, then point your coding agent at
`ts/apps/sdk/openapi.json`. Everything a person can do in AgentSky has an operation there.

Each package carries its own `LICENSE`, and every package published to npm a `NOTICE` whose names-and-marks
paragraph matches this repository's `NOTICE` (the export refuses one that differs). The reference app for the SDK is
`ts/apps/sdk/examples/session-receipt.mjs`. This repository is exported from AgentSky's main
repository; changes land there first. The export has been prepared and is checked on every change, but it has not been
published yet: there is no public repository to clone today.

## Build the exported source

Use Node 22.13 or later and Python 3.12 or later. The export includes a dependency
lockfile projected from the source repository's exact installed workspace graph.
It retains selected workspace links and transitive dependencies. Export fails if
an included package depends on an omitted private workspace or its manifest no
longer matches the source lockfile.

```sh
cd ts
npm ci --ignore-scripts
npm run build
npm test
```

This builds the SDK, CLI, ACP adapter and HarnessKit with type declarations where
those packages publish them, and the Web Starter's static site into `apps/web-starter/dist`. The shared interface packages ship TypeScript source
for a consuming application's bundler. The actl distribution can be built without
installing runtime services.

```sh
python3 py/scripts/build_actl_zipapp.py /tmp/agentsky-actl
PYTHONPATH=py/actl/src python3 -m pytest py/tests/test_actl_zipapp.py py/tests/test_actl_release_check.py
```

Install pytest in your development environment before the test command.

## Mac application

The export includes `desktop/`: the app shell, the Mac interface, lockfiles,
licenses and third-party notices. Its default configuration connects to AgentSky.
Read `desktop/NOTICE` and `desktop/ui/NOTICE` before distributing a renamed build.

```sh
cd desktop
npm ci
npm run build:ui
```

Interface builds run on macOS and Linux.

Some features are closed implementations that the official AgentSky build includes
and this source does not: Computer History, dictation and on-device speech, Mac app
access (Mail, Calendar, Notes, Reminders, Contacts), the WeChat and CRM plugins, and
the native helper (`desktop/native`) they and the secure file tools run on. A build
of this source runs without them. Each one reads as not installed: its settings page
or plugin card says so, its agent tools are not offered or answer that it is
unavailable, and nothing records or listens. `npm run build:helper` reports that
there is no helper to build. The app reaches these features only through
`desktop/src/main/closed-features.js`; tests that need one skip.

Device capabilities are plugins. Computer use and browser use (Chrome login import and
the sharing of browser sign-ins) are closed plugins that the official AgentSky build
bundles. This source has no plugins, so its build shows those capabilities in Settings
as installable or not available. The app loads a device plugin only through the contract in
`desktop/src/main/device-plugins.js`, which covers discovery, a versioned capability
handshake, the switch, and install and uninstall. Installs come from
`/v1/plugins/{id}/device-package` and must carry a signature by a key pinned in
`desktop/src/main/device-plugin-keys.json`. The committed editor bundles and generated interface
copies support a standalone Mac build. Rebuilding the original rich-editor bundle
from Web editor source requires the Web source closure described below.

## Application boundaries still being migrated

The Mac application currently uses both public `/v1` operations and the hosted
`/api/desktop` compatibility service for its Session workspace. These routes need
migration to public operations for a fully independent API consumer. Replacing
backend endpoints also requires issuer-bound credentials and brand configuration.

The full Web application lives in `ts/apps/agent-use` in the source repository.
It currently requires its consumer database, `web-auth`, `ast-db` helpers and
private platform routes under `/api/agent-use` and `/api/internal/workspace`.
Those dependencies must be replaced by public API contracts before that full app
can join this export without bringing in the private backend. The Web Starter
(`ts/apps/web-starter`) is the exported web client: it calls only `/v1` and the
sign-in service, and `scripts/open-source/web-starter.test.mjs` fails when its
import graph reaches a package outside this export. The Mac
build and package build checks cover the source listed above; full Web and mobile
application builds remain separate delivery requirements.

The next application migration covers identity and default provisioning, composer
model offers, Session creation/messages/stop, members, Memory, Storage and usage
receipts. Each route must preserve authorization and failure behavior across the
Web, Mac, SDK, CLI and MCP. A signed fork's login, first completed Session and
notification navigation require their own end-to-end verification.
