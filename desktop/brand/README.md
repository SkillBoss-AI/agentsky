# brand

The names and identifiers AgentSky for Mac ships under, in one place:
[brand.json](brand.json). The code is Apache-2.0, but these values are AgentSky's
names and marks (see [../NOTICE](../NOTICE)): a fork ships under its own.

| Field | What it names |
| --- | --- |
| `productName`, `displayName`, `devProductName`, `localProductName`, `qaProductName` | the app, as macOS, the sign-in page and the data folders show it |
| `bundleId`, `localBundleId`, `helperBundleId`, `helperName` | the app, the local test build and the native helper |
| `identifierPrefix` | the helper's dispatch queues |
| `urlScheme`, `appHost` | `agentsky://` links and the `app://agentsky` origin the interface is served from |
| `fileActivityId`, `keychain` | the Files activity record and the WeChat key store |
| `chrome` | the native messaging host, the extension's name, description, key and ids |
| `updateFeed`, `copyright` | where updates are read from, and the copyright line |
| `endpoints` | the API, console, web app and model gateway this build talks to, and `overrideHosts`: the https hosts (and their subdomains) a run-time `AGENTSKY_*_BASE` variable may point at besides loopback |
| `macUsageDescriptions` | the sentences macOS shows when it asks for a permission |

Main-process code reads them with `require("../../brand")`. Files that cannot
require them get them from `node scripts/sync-brand.js`, and
`test/brand.test.js` fails when any of them is out of date or an identifier is
written by hand elsewhere.

To rebrand: edit `brand.json`, replace the icons in `resources/` and
`chrome-extension/`, run `node scripts/sync-brand.js`, and run the tests. A new
extension key gives a new extension id; put both in `chrome`.

`src/main/config.js` validates `endpoints` when the app starts: every default
must be https without credentials, query or fragment, and `overrideHosts` holds
bare host names. A run-time override to any other host is ignored, so an
environment variable alone cannot send a person's token somewhere the brand did
not list. `test/brand-fork.test.js` builds the synced files and the endpoint
table from a second, synthetic brand to prove a fork needs nothing but this file.

## Trademarks

The Apache-2.0 license covers the code, not the AgentSky name, logo or icons
(Apache-2.0 section 6). A fork must change `productName` and the other names
here, the bundle and extension ids, the URL scheme, the update feed and
`endpoints`, and replace the icons, before it ships. Signing a fork needs its own
Apple team for its bundle id, its own update-feed host and its own Chrome Web
Store listing; none of those can come from this repository.

The module was first written in PR #5252 (commit 3179215343) and ported here on
its own.
