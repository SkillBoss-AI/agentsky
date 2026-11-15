"use strict";

// The shell journeys of the Mac core suite, one process instead of one per file.
// Each block below was its own test file (test diet, 2026-11-09): window-recovery, brand, brand-fork.

const { describe: coreGroup } = require("node:test");

coreGroup("window-recovery", () => {
const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { reloadWhenPageDies } = require("../src/main/window-recovery");

function page() {
  const contents = new EventEmitter();
  contents.reloads = 0;
  contents.reload = () => { contents.reloads += 1; };
  contents.isDestroyed = () => false;
  return contents;
}

test("a page that crashes reloads, and a clean exit does not", () => {
  const contents = page();
  reloadWhenPageDies(contents);
  contents.emit("render-process-gone", {}, { reason: "crashed" });
  assert.equal(contents.reloads, 1);
  contents.emit("render-process-gone", {}, { reason: "clean-exit" });
  assert.equal(contents.reloads, 1);
});

test("a page that keeps dying stops reloading, and recovers after a minute", () => {
  const contents = page();
  let at = 0;
  reloadWhenPageDies(contents, { now: () => at });
  for (let i = 0; i < 5; i += 1) contents.emit("render-process-gone", {}, { reason: "oom" });
  assert.equal(contents.reloads, 3);
  at = 61_000;
  contents.emit("render-process-gone", {}, { reason: "oom" });
  assert.equal(contents.reloads, 4);
});
});

coreGroup("brand", () => {
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const BRAND = require("../brand");
const { syncedFiles, withoutSyncedValues } = require("../scripts/sync-brand");

const DESKTOP = path.join(__dirname, "..");
const BASELINE = path.join(__dirname, "brand-baseline.json");
const TEXT = new Set([".js", ".mjs", ".cjs", ".swift", ".json", ".yml", ".yaml", ".plist", ".html", ".css", ".sh"]);
const SKIPPED = new Set(["brand", "test", "e2e", "docs", "dist", "node_modules", "resources", "Tests", "computer-use-bin", "speech-runtime", "sqlcipher", "subscription-adapter"]);
const GENERATED_FROM_WEB = /^ui\/src\/(web-[^/]+|assets\/.+)$/;
const COMMENT_LINE = /^\s*(\/\/|\/\*|\*)/;

function sources(dir = DESKTOP, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const relative = path.relative(DESKTOP, full).split(path.sep).join("/");
    if (entry.isDirectory()) {
      // build/device-plugins is the closed plugins staged by build-helper, not this package's source.
      if (!SKIPPED.has(entry.name) && !entry.name.startsWith(".") && relative !== "build/device-plugins") sources(full, out);
    } else if (TEXT.has(path.extname(entry.name)) && entry.name !== "package-lock.json" && !GENERATED_FROM_WEB.test(relative)) out.push(relative);
  }
  return out.sort();
}

function code(file) {
  const text = withoutSyncedValues(file, fs.readFileSync(path.join(DESKTOP, file), "utf8"));
  return /\.(c?m?js|swift)$/.test(file) ? text.split("\n").filter((line) => !COMMENT_LINE.test(line)).join("\n") : text;
}

function identifiers() {
  return [
    `${BRAND.identifierPrefix}.`,
    BRAND.bundleId, BRAND.localBundleId, BRAND.helperBundleId, BRAND.fileActivityId,
    ...Object.values(BRAND.keychain),
    BRAND.chrome.nativeHost, BRAND.chrome.extensionId, BRAND.chrome.storeExtensionId, BRAND.chrome.extensionKey,
    `${BRAND.urlScheme}://`, `app://${BRAND.appHost}`,
    BRAND.updateFeed, BRAND.copyright,
  ];
}

function count(text, needle) {
  let found = 0;
  for (let at = text.indexOf(needle); at !== -1; at = text.indexOf(needle, at + needle.length)) found += 1;
  return found;
}

test("every file written from brand/brand.json matches it", () => {
  for (const [file, content] of syncedFiles()) {
    assert.equal(fs.readFileSync(path.join(DESKTOP, file), "utf8"), content, `${file} is out of date; run node scripts/sync-brand.js`);
  }
});

test("no identifier of the brand is written by hand outside brand/", () => {
  const needles = identifiers();
  const found = [];
  for (const file of sources()) {
    const text = code(file);
    for (const needle of needles) if (text.includes(needle)) found.push(`${file}: ${needle.length > 40 ? `${needle.slice(0, 40)}…` : needle}`);
  }
  assert.deepEqual(found, [], "read these from require(\"../brand\") (or the generated Brand in Swift), or add the place to scripts/sync-brand.js");
});

test("the product name is written by hand no more often than the baseline, which only goes down", () => {
  const baseline = JSON.parse(fs.readFileSync(BASELINE, "utf8"));
  const counts = {};
  for (const file of sources()) {
    const found = count(code(file), BRAND.productName);
    if (found) counts[file] = found;
  }
  const grown = Object.entries(counts).filter(([file, found]) => found > (baseline[file] ?? 0)).map(([file, found]) => `${file}: ${found} (baseline ${baseline[file] ?? 0})`);
  assert.deepEqual(grown, [], `write ${BRAND.productName} as BRAND.productName (or Brand.productName in Swift) instead`);
  // A baseline entry for a file this checkout does not have (the open-source export leaves the closed ones out) is not a drop.
  const shrunk = Object.entries(baseline).filter(([file, allowed]) => fs.existsSync(path.join(DESKTOP, file)) && (counts[file] ?? 0) < allowed).map(([file, allowed]) => `${file}: ${counts[file] ?? 0} (baseline ${allowed})`);
  assert.deepEqual(shrunk, [], "lower these entries in test/brand-baseline.json");
});
});

coreGroup("brand-fork", () => {
// A fork changes brand/brand.json and nothing else: the files sync-brand.js owns and the endpoint table must follow it.

const test = require("node:test");
const assert = require("node:assert/strict");
const BRAND = require("../brand");
const { syncedFiles, SWIFT } = require("../scripts/sync-brand");
const { brandEndpoints, endpoints, gatewayEndpoint } = require("../src/main/config");

const FORK = {
  ...structuredClone(BRAND),
  productName: "ForkSky",
  displayName: "ForkSky for Mac",
  bundleId: "org.forksky.desktop",
  localBundleId: "org.forksky.desktop.local",
  localProductName: "ForkSky Local",
  helperBundleId: "org.forksky.desktop.helper",
  helperName: "ForkSky Helper",
  identifierPrefix: "org.forksky",
  urlScheme: "forksky",
  copyright: "Copyright © 2026 Fork Example",
  updateFeed: "https://downloads.forksky.example/mac/",
  keychain: { wechat: "org.forksky.wechat", wechatUnsigned: "org.forksky.wechat.unsigned" },
  chrome: { ...BRAND.chrome, nativeHost: "org.forksky.chrome", extensionName: "ForkSky" },
  endpoints: {
    api: "https://api.forksky.example/v1",
    console: "https://console.forksky.example",
    app: "https://forksky.example",
    gateway: "https://gateway.forksky.example",
    overrideHosts: ["staging.forksky.example"],
  },
};

test("a second brand rewrites every synced file and leaves none of the first brand's identifiers in them", () => {
  const files = syncedFiles(undefined, FORK);
  const builder = files.get("electron-builder.yml");
  assert.match(builder, /^appId: org\.forksky\.desktop$/m);
  assert.match(builder, /^productName: ForkSky$/m);
  assert.match(builder, /schemes: \[forksky\]/);
  assert.match(builder, /url: https:\/\/downloads\.forksky\.example\/mac\//);
  // The helper's sources are closed and left out of the open-source export; a checkout with them rebrands them too.
  const helperBrand = files.get(SWIFT);
  if (helperBrand !== undefined) assert.match(helperBrand, /wechatKeychainService = "org\.forksky\.wechat"/);
  // The Chrome extension ships with the closed browser-use plugin; a checkout with it rebrands it too.
  const extension = files.get("../device-plugins/browser-use/chrome-extension/background.js");
  if (extension !== undefined) assert.match(extension, /const HOST = "org\.forksky\.chrome";/);
  assert.match(files.get("package.json"), /"productName": "ForkSky"/);
  for (const [file, text] of files) {
    for (const old of [BRAND.bundleId, BRAND.helperBundleId, BRAND.chrome.nativeHost, BRAND.updateFeed, ...Object.values(BRAND.keychain)]) {
      assert.ok(!text.includes(old), `${file} still names ${old}`);
    }
  }
});

test("a second brand's endpoints are the defaults, and its listed staging host can be chosen at run time", () => {
  assert.deepEqual(endpoints({}, FORK), { apiBase: "https://api.forksky.example/v1", consoleBase: "https://console.forksky.example", appBase: "https://forksky.example" });
  assert.equal(gatewayEndpoint({}, FORK), "https://gateway.forksky.example");
  assert.deepEqual(endpoints({ AGENTSKY_API_BASE: "https://api.staging.forksky.example/v1/", AGENTSKY_APP_BASE: "https://staging.forksky.example" }, FORK), {
    apiBase: "https://api.staging.forksky.example/v1",
    consoleBase: "https://console.forksky.example",
    appBase: "https://staging.forksky.example",
  });
  assert.equal(gatewayEndpoint({ AGENTSKY_GATEWAY_BASE: "https://gw.staging.forksky.example" }, FORK), "https://gw.staging.forksky.example");
});

test("a run-time override to an unlisted, plain-http or credentialed host is ignored", () => {
  const refused = [
    "https://evil.example/v1",
    "https://staging.forksky.example.evil.example",
    "https://notstaging.forksky.example",
    "http://staging.forksky.example",
    "https://user:pass@staging.forksky.example",
    "https://staging.forksky.example/v1?token=1",
    "https://staging.forksky.example/#x",
    "file:///etc/passwd",
    "not a url",
  ];
  for (const value of refused) {
    assert.equal(endpoints({ AGENTSKY_API_BASE: value }, FORK).apiBase, "https://api.forksky.example/v1", value);
    assert.equal(gatewayEndpoint({ AGENTSKY_GATEWAY_BASE: value }, FORK), "https://gateway.forksky.example", value);
  }
  assert.equal(endpoints({ AGENTSKY_API_BASE: "http://127.0.0.1:4601/v1/" }, FORK).apiBase, "http://127.0.0.1:4601/v1");
});

test("the shipped brand lists no override host, so only loopback can replace its endpoints", () => {
  assert.deepEqual(brandEndpoints().overrideHosts, []);
  assert.equal(endpoints({ AGENTSKY_API_BASE: "https://api.staging.agentsky.dev/v1" }).apiBase, "https://api.agentsky.dev/v1");
});

test("a brand whose endpoint table is not valid stops the app instead of falling back", () => {
  assert.throws(() => brandEndpoints({ endpoints: { ...FORK.endpoints, api: "http://api.forksky.example/v1" } }), /endpoints\.api/);
  assert.throws(() => brandEndpoints({ endpoints: { ...FORK.endpoints, gateway: "https://u:p@gateway.forksky.example" } }), /endpoints\.gateway/);
  assert.throws(() => brandEndpoints({ endpoints: { ...FORK.endpoints, overrideHosts: ["*.forksky.example"] } }), /overrideHosts/);
  assert.throws(() => brandEndpoints({ endpoints: { ...FORK.endpoints, overrideHosts: ["https://staging.forksky.example"] } }), /overrideHosts/);
});
});
