# Shell contract, version 10

The interface of AgentSky for Mac is the `@agentsky/desktop-ui` package (`ui/` in this repository). It runs in sandboxed, context-isolated windows and reaches the rest of the app only through what this contract allows: the bridges the preloads expose, the events the main process pushes, and the files the app serves it. Everything else (the platform, the file system, the helper, the keychain) is the shell's, behind these calls.

The version above is `SHELL_CONTRACT` in `src/main/ui-package.js`; the package declares the version it was built for in its `package.json` (`agentsky.shellContract`), and the shell refuses a package built for another. Bump it when a call or event changes shape or goes away; adding a call keeps the version, since an older interface simply does not use it.

## The inventory of calls and events

The list of every call, its channel and its payload, every event and every relayed message type is generated from the code, never written by hand and never committed:

```sh
node scripts/shell-contract.js           # writes docs/generated/shell-calls.md (ignored by git)
node scripts/shell-contract.js --stdout  # prints it
```

A committed copy could not stay true: two changes that each add a call would each carry their own copy, and the merge of both would match neither. This page holds only the rules, which change by hand and conflict when two changes disagree about them. The calls themselves are checked from the code: `test/shell-contract.test.js` fails when a bridge call has no handler, and the agent-surface gate (`scripts/agent-surface/agent-surface.mjs`) reads the same bridge from `src/preload.js` and fails when a call has no decision in its map.

## How a call works

- A call is `window.agentsky.<namespace>.<name>(payload)`: one JSON-serialisable object (or nothing), answered with a promise. The preload turns it into `ipcRenderer.invoke(channel, payload)`; the main process answers `{ ok: true, value }` or `{ ok: false, error: { code, message } }`, and `ui/src/bridge.mjs` unwraps that into a value or a thrown `BridgeError`. A missing payload reaches the handler as `{}`.
- Every call is answered only for the main frame of the main window on an `app://agentsky/` page (`handle` in `src/main/index.js`); any other sender gets an error.
- `window.agentsky.on(event, listener)` subscribes to one of the events in `EVENTS` in `src/preload.js` and returns the unsubscribe function; an unknown event name throws. The listener gets the event's payload as its one argument.
- `window.agentsky.dictation.start/stop/cancel` are fire-and-forget (`ipcRenderer.send`); their outcome arrives as `dictation:event`.
- `window.agentsky.paths.of(file)` returns the path of a `File` the person dropped or chose (`webUtils.getPathForFile`).
- `bootstrap()` synchronously returns the trusted per-window initial workspace and optional fixed Result capture request from preload arguments. It never changes the shared workspace preference. A Result request is bound to its originating window, top frame, document nonce, request id and native authorization lifetime; `arena.resultReady` and `arena.resultReply` only settle that existing request.
- Every call-notes event (`meeting-notes:event`) is one object with a `type`; the fields each type carries are `PAGE_EVENTS` in `src/main/meeting-events.js`, the contract the Meetings device plugin sends by.

## Local native history

Native history remains profile-owned. Claude's stable per-native-owner configuration contexts reference each selected owner's global configuration and secure-storage namespace. Their only history link points to that same profile's canonical private projects directory; external links, other profiles and linked project descendants are refused. Collectors, export and cloud return read or write the canonical directory directly. A selected account owns credentials and configuration, while a legacy migration resolves history through the original shared-history environment. Changing an account does not rebind a configuration path another active turn is using.

## Pages and files

The shell serves the package's `dist/` under `app://agentsky/` on the app's own session partition (`src/main/app-protocol.js`): `/` is `index.html`, and any path under `dist/` with a known extension (`.html`, `.css`, `.js`, `.mjs`, `.svg`, `.png`, `.ico`, `.wasm`, `.ttf`, `.otf`, `.pfb`, `.bcmap`) resolves; nothing else does. Every response carries a content security policy of `default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data: https:; font-src 'self'; connect-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'`, so a page runs only its own scripts, loads only its own styles, connects only to its own origin, and shows pictures from its own files, data URLs and https.

The windows load, with their preloads:

| Page | Window | Preload | Bridge |
|---|---|---|---|
| `/index.html` | the main window (`src/main/index.js`) | `src/preload.js` | `window.agentsky` |
| `/quick-ask.html` | the Quick Ask panel (`src/main/quick-ask.js`) | `src/preload-quick-ask.js` | `window.agentskyQuickAsk` |

The Quick Ask bridge is answered only for the Quick Ask page (`quickAsk.accepts` in `src/main/index.js`). Its `open` takes a view of `new` or `settings`.

The generated `ui/src/web-dom-picture.mjs` is the sole renderer resource-fetch exception: it embeds the app's static fonts and logos into a complete PNG through the shared DOM picture owner. Its generator must match the canonical implementation. The unchanged `connect-src 'self'` and `resolveAsset` static extension/path boundary still apply; this is not a business API or arbitrary network interface. All other interface modules keep the fetch prohibition.

The main page also loads files by path at run time, so they must be in `dist/`: `/editors/editors.mjs` and `/editors/editors.css` (the artifact editors, imported when an editor opens), `/vendor/mermaid.js` (the diagram library, as a plain script when the first diagram draws), and `/vendor/pdf.worker.min.mjs` (the pinned PDF.js worker for Preview). Its CMaps, standard fonts and WASM decoders are under `/vendor/pdfjs/`. Pictures the pages name by path live under `/assets/`.

## Artifact views: `window.postMessage` relays

The artifact preview and editor views are not the package's pages: they show an artifact's own document. `src/preload-artifact-edit.js` and `src/preload-artifact-annotate.js` run inside that document and relay `window.postMessage` traffic between it and the main process. The package draws the controls around those views and never scripts their contents; its pages see only the results, through `artifacts.*` calls and the `artifacts:edit-message` and `artifacts:annotation` events.

- **Editing** (`src/preload-artifact-edit.js`): page messages of the types in its `RELAYED` set go to the main process on `artifacts:edit-message`; the main process answers `artifacts:editability` `{ token, enabled }`, posted into the page as `{ type: "artifact-editability", token, enabled }`.
- **Annotating** (`src/preload-artifact-annotate.js`): page messages on channel `agentsky-preview-annotation` of the types in its `FROM_PAGE` set go to the main process on `artifacts:annotation-from-page`; the main process posts `artifacts:annotation-to-page` messages of the types in its `TO_PAGE` set into the page on the same channel.

## What the interface keeps for itself

The pages use the browser's own `localStorage` and `sessionStorage` on the `app://agentsky` origin for presentation state only (the chosen workspace, dock width, recent pages, drafts, dismissed notices, a side chat's thread), under the app's session partition, which the shell owns. Nothing else outside this contract is reached: the package's sources contain no `require`, no Node or Electron globals, no business `fetch` or `WebSocket` (only the canonical static export-resource owner above may fetch app assets) and no `window.open`; every link opens through `app.openExternal`. `test/shell-contract.test.js` searches the package for such direct access, checks that this page states the shell's version, origin and content security policy, and checks that every bridge call has a handler.
