"use strict";

// The device-plugin contract (version 1): how the open Mac app finds, checks, loads, installs and removes the
// plugins that reach this Mac's devices (computer use, browser use). Their implementations are closed and live
// outside this app's source; the official build bundles them, and a build without them shows each capability as
// installable or unavailable. Nothing here knows what a plugin does: a plugin is a folder with a `plugin.json`
// and an entry module, and it reaches the app only through the host modules listed in HOST_MODULES.

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const BRAND = require("../../brand");

const CONTRACT = 1;
const MANIFEST = "plugin.json";
const RELEASE = "release.json";
const PACKAGE = "package.zip";
const ID = /^[a-z][a-z0-9-]{1,40}$/;
const VERSION = /^\d+\.\d+\.\d+$/;
const CAPABILITY = /^[a-z][a-z0-9.-]*@\d+$/;
const SIGNED_PREFIX = "agentsky-device-plugin";

/** What the window shows for a plugin, by status. */
const STATUS = Object.freeze({
  active: "active",
  disabled: "disabled",
  notInstalled: "not-installed",
  incompatible: "incompatible",
  untrusted: "untrusted",
  failed: "failed",
  unsupported: "unsupported-platform",
});

/** The plugins this app knows to offer, with the capability each provides, whether or not one is installed. */
const KNOWN = Object.freeze({
  "computer-use": { name: "Computer use", capability: "computer-use.reach@1" },
  "browser-use": { name: "Web browser", capability: "browser-use.reach@1" },
  meetings: { name: "Meetings", capability: "meetings.notes@1" },
});

class DevicePluginError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function compareVersions(a, b) {
  const left = a.split(".").map(Number);
  const right = b.split(".").map(Number);
  for (let i = 0; i < 3; i += 1) if (left[i] !== right[i]) return left[i] - right[i];
  return 0;
}

/** A plugin.json read and checked, or the reason it is refused. */
function readManifest(dir) {
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(path.join(dir, MANIFEST), "utf8"));
  } catch {
    return { error: "This plugin has no readable plugin.json." };
  }
  if (!ID.test(manifest?.id ?? "")) return { error: "This plugin's id is not valid." };
  if (!VERSION.test(manifest.version ?? "")) return { error: "This plugin's version is not valid." };
  if (typeof manifest.entry !== "string" || manifest.entry.includes("..") || path.isAbsolute(manifest.entry)) return { error: "This plugin's entry is not valid." };
  const range = manifest.contract ?? {};
  if (!Number.isInteger(range.min) || !Number.isInteger(range.max) || range.min > range.max) return { error: "This plugin does not say which contract it speaks." };
  if (!Array.isArray(manifest.capabilities) || manifest.capabilities.length === 0 || !manifest.capabilities.every((name) => CAPABILITY.test(name))) {
    return { error: "This plugin does not list its capabilities." };
  }
  return { manifest };
}

function sha256File(file) {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

/** The bytes a release signature covers: the plugin, its version and its package's digest. */
function signedMessage({ id, version, sha256 }) {
  return Buffer.from(`${SIGNED_PREFIX}\n${id}\n${version}\n${sha256}\n`, "utf8");
}

/** Whether `release` carries a valid Ed25519 signature from one of `trustedKeys` ({ keyId: PEM public key }). */
function signatureValid(release, trustedKeys) {
  const pem = trustedKeys?.[release?.key_id];
  if (!pem || typeof release.signature !== "string") return false;
  try {
    return crypto.verify(null, signedMessage(release), crypto.createPublicKey(pem), Buffer.from(release.signature, "base64"));
  } catch {
    return false;
  }
}

function extractZip(archive, destination, spawnImpl) {
  return new Promise((resolve, reject) => {
    const child = spawnImpl("/usr/bin/ditto", ["-x", "-k", archive, destination], { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    child.stderr?.on("data", (chunk) => { stderr = (stderr + chunk).slice(-1000); });
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(stderr.trim() || `ditto exited with status ${code}`))));
  });
}

/**
 * The device plugins on this Mac.
 *
 * `roots` are where plugins are found, each `{ dir, source }`: `installed` (downloaded through the API, each
 * folder holding a signed `release.json` and the `package.zip` it was unpacked from), `bundled` (inside the
 * signed app, sealed by its code signature) and `checkout` (a development checkout beside `desktop/`, used only
 * by an unpackaged app). Of a plugin's compatible, trusted copies the newest version loads.
 *
 * `hostModules` is everything a plugin may use of the app, by name; `settings` holds the per-plugin switch
 * (`{ read(), write(patch) }`, key `devicePlugins`); `api` is the `/v1` client and `fetch` downloads a package.
 */
class DevicePlugins {
  constructor({ roots = [], installDir = null, platform = process.platform, arch = process.arch, packaged = false, trustedKeys = {}, hostModules = {}, settings = null, api = null, fetch: fetchImpl = null, spawnImpl = spawn, requireImpl = require, appVersion = "0.0.0" } = {}) {
    this.roots = roots;
    this.installDir = installDir;
    this.platform = platform;
    this.arch = arch;
    this.packaged = packaged;
    this.trustedKeys = trustedKeys;
    this.hostModules = hostModules;
    this.settings = settings;
    this.api = api;
    this.fetch = fetchImpl;
    this.spawnImpl = spawnImpl;
    this.requireImpl = requireImpl;
    this.appVersion = appVersion;
    this.loaded = new Map();
    this.failures = new Map();
  }

  /** Every copy of every plugin found, checked but not loaded: `{ id, version, dir, source, manifest?, refused? }`. */
  discover() {
    const found = [];
    for (const root of this.roots) {
      if (root.source === "checkout" && this.packaged) continue;
      let names = [];
      try { names = fs.readdirSync(root.dir); } catch { continue; }
      for (const name of names.sort()) {
        const dir = path.join(root.dir, name);
        if (!fs.existsSync(path.join(dir, MANIFEST))) continue;
        const { manifest, error } = readManifest(dir);
        if (error) { found.push({ id: name, dir, source: root.source, refused: { status: STATUS.failed, reason: error } }); continue; }
        found.push({ id: manifest.id, version: manifest.version, dir, source: root.source, manifest, refused: this.refusal(manifest, dir, root.source) });
      }
    }
    return found;
  }

  /** Why a copy cannot load, or null: the platform, the contract range, then trust. */
  refusal(manifest, dir, source) {
    if (Array.isArray(manifest.platforms) && !manifest.platforms.includes(this.platform)) {
      return { status: STATUS.unsupported, reason: `${manifest.name ?? manifest.id} does not run on this computer.` };
    }
    if (CONTRACT < manifest.contract.min || CONTRACT > manifest.contract.max) {
      return { status: STATUS.incompatible, reason: `${manifest.name ?? manifest.id} ${manifest.version} needs a ${CONTRACT < manifest.contract.min ? "newer" : "older"} ${BRAND.productName}.` };
    }
    if (source === "installed") {
      let release = null;
      try { release = JSON.parse(fs.readFileSync(path.join(dir, RELEASE), "utf8")); } catch {}
      const archive = path.join(dir, PACKAGE);
      if (!release || release.id !== manifest.id || release.version !== manifest.version || !signatureValid(release, this.trustedKeys)
        || !fs.existsSync(archive) || sha256File(archive) !== release.sha256) {
        return { status: STATUS.untrusted, reason: `${manifest.name ?? manifest.id} is not signed by ${BRAND.productName}, so it was not loaded.` };
      }
    }
    return null;
  }

  /** The copy of `id` that would load: the newest compatible trusted one, a bundled copy winning a tie. */
  candidate(id) {
    const copies = this.discover().filter((copy) => copy.id === id);
    const usable = copies.filter((copy) => !copy.refused);
    const rank = { bundled: 2, installed: 1, checkout: 0 };
    usable.sort((a, b) => compareVersions(b.version, a.version) || rank[b.source] - rank[a.source]);
    return { copy: usable[0] ?? null, refused: copies.find((copy) => copy.refused) ?? null };
  }

  enabled(id) {
    return this.settings?.read()?.devicePlugins?.[id]?.enabled !== false;
  }

  /**
   * Loads `id` and runs its handshake: `activate(host)` answers `{ contract, capabilities }`, and every capability
   * the manifest lists must be there. Answers the capability object, or null when the plugin is absent, off or
   * refused (its `state(id)` says why). A plugin loads once per run.
   */
  load(id) {
    if (this.loaded.has(id)) return this.loaded.get(id);
    if (!this.enabled(id)) return null;
    const { copy } = this.candidate(id);
    if (!copy) return null;
    try {
      // A copy replaced at the same path (an update, a reinstall) must not load from Node's module cache.
      if (this.requireImpl === require) {
        const real = `${fs.realpathSync(copy.dir)}${path.sep}`;
        for (const key of Object.keys(require.cache)) if (key.startsWith(real)) delete require.cache[key];
      }
      const entry = this.requireImpl(path.join(copy.dir, copy.manifest.entry));
      if (typeof entry?.activate !== "function") throw new DevicePluginError("handshake", "The plugin has no activate function.");
      const answer = entry.activate(this.host(copy.manifest));
      if (answer?.contract !== CONTRACT) throw new DevicePluginError("handshake", `The plugin answered contract ${answer?.contract}, not ${CONTRACT}.`);
      for (const name of copy.manifest.capabilities) {
        if (!answer.capabilities?.[name]) throw new DevicePluginError("handshake", `The plugin did not provide ${name}.`);
      }
      const loaded = { id, version: copy.version, source: copy.source, manifest: copy.manifest, capabilities: answer.capabilities };
      this.loaded.set(id, loaded);
      this.failures.delete(id);
      return loaded;
    } catch (error) {
      this.failures.set(id, error?.message ?? String(error));
      return null;
    }
  }

  /** One capability (`name@major`) of a loaded plugin, or null. */
  capability(id, name) {
    return this.load(id)?.capabilities?.[name] ?? null;
  }

  /** What the plugin module may use: the contract version, this app, and the host modules by name. */
  host(manifest) {
    const modules = this.hostModules;
    return Object.freeze({
      contract: CONTRACT,
      app: Object.freeze({ version: this.appVersion, packaged: this.packaged, platform: this.platform, arch: this.arch }),
      plugin: Object.freeze({ id: manifest.id, version: manifest.version }),
      module(name) {
        if (!Object.hasOwn(modules, name)) throw new DevicePluginError("host", `This ${BRAND.productName} does not provide ${name} to plugins.`);
        return modules[name];
      },
    });
  }

  /** What the window shows for `id`: `{ id, name, status, version?, source?, reason?, installable }`. */
  state(id) {
    const known = KNOWN[id] ?? { name: id };
    const installable = Boolean(this.api && this.installDir && this.fetch);
    const base = { id, name: known.name, installable };
    const { copy, refused } = this.candidate(id);
    if (!copy) {
      if (refused) return { ...base, status: refused.refused.status, version: refused.version ?? null, reason: refused.refused.reason };
      return { ...base, status: STATUS.notInstalled, reason: installable ? `${known.name} is not installed. Install it to use it.` : `${known.name} is not available in this build.` };
    }
    const out = { ...base, version: copy.version, source: copy.source, removable: copy.source === "installed" };
    if (!this.enabled(id)) return { ...out, status: STATUS.disabled };
    if (this.failures.has(id)) return { ...out, status: STATUS.failed, reason: this.failures.get(id) };
    return { ...out, status: STATUS.active };
  }

  list() {
    const ids = new Set([...Object.keys(KNOWN), ...this.discover().map((copy) => copy.id)]);
    return [...ids].map((id) => this.state(id));
  }

  setEnabled(id, enabled) {
    const current = this.settings?.read()?.devicePlugins ?? {};
    this.settings?.write({ devicePlugins: { ...current, [id]: { ...(current[id] ?? {}), enabled: enabled === true } } });
    if (enabled !== true) this.loaded.delete(id);
    return this.state(id);
  }

  /**
   * Downloads and installs `id` through the public API: the release names a package URL, its SHA-256 and an
   * Ed25519 signature by one of the app's trusted keys. Nothing is unpacked before the digest and the signature
   * check out, and the unpacked plugin.json must name the same plugin and version.
   */
  async install(id) {
    if (!ID.test(id)) throw new DevicePluginError("invalid", "That is not a plugin.");
    if (!this.api || !this.installDir || !this.fetch) throw new DevicePluginError("unavailable", "Installing plugins is not available in this build.");
    const query = new URLSearchParams({ platform: this.platform, arch: this.arch, contract: String(CONTRACT) });
    const release = await this.api.request("GET", `/plugins/${encodeURIComponent(id)}/device-package?${query}`);
    if (release?.id !== id || !VERSION.test(release.version ?? "") || !/^[a-f0-9]{64}$/.test(release.sha256 ?? "") || typeof release.url !== "string") {
      throw new DevicePluginError("release", `${BRAND.productName} did not describe this plugin's package.`);
    }
    if (!signatureValid(release, this.trustedKeys)) throw new DevicePluginError("untrusted", `This plugin's package is not signed by ${BRAND.productName}, so it was not installed.`);
    const response = await this.fetch(release.url);
    if (!response?.ok) throw new DevicePluginError("download", "The plugin could not be downloaded. Try again.");
    const bytes = Buffer.from(await response.arrayBuffer());
    if (crypto.createHash("sha256").update(bytes).digest("hex") !== release.sha256) throw new DevicePluginError("digest", "The downloaded plugin did not match its signature, so it was not installed.");
    const target = path.join(this.installDir, id);
    const staging = `${target}.installing-${crypto.randomUUID()}`;
    fs.mkdirSync(staging, { recursive: true });
    try {
      fs.writeFileSync(path.join(staging, PACKAGE), bytes);
      await extractZip(path.join(staging, PACKAGE), staging, this.spawnImpl);
      const { manifest, error } = readManifest(staging);
      if (error || manifest.id !== id || manifest.version !== release.version) throw new DevicePluginError("manifest", `The downloaded plugin is not the one ${BRAND.productName} described.`);
      fs.writeFileSync(path.join(staging, RELEASE), `${JSON.stringify({ id, version: release.version, sha256: release.sha256, key_id: release.key_id, signature: release.signature }, null, 2)}\n`);
      fs.rmSync(target, { recursive: true, force: true });
      fs.renameSync(staging, target);
    } catch (error) {
      fs.rmSync(staging, { recursive: true, force: true });
      throw error;
    }
    this.loaded.delete(id);
    this.failures.delete(id);
    return this.state(id);
  }

  /** Removes the downloaded copy of `id`; a bundled copy stays, and takes over on the next start. */
  uninstall(id) {
    if (!ID.test(id) || !this.installDir) throw new DevicePluginError("invalid", "That is not an installed plugin.");
    fs.rmSync(path.join(this.installDir, id), { recursive: true, force: true });
    this.loaded.delete(id);
    return this.state(id);
  }
}

/** Where this app looks for plugins: downloaded ones, the ones the app bundles, and a checkout's closed tree. */
function defaultRoots({ userData, resourcesPath, packaged, checkoutRoot = path.join(__dirname, "..", "..", "..", "device-plugins") }) {
  return [
    { dir: path.join(userData, "device-plugins"), source: "installed" },
    ...(packaged && resourcesPath ? [{ dir: path.join(resourcesPath, "plugins"), source: "bundled" }] : []),
    ...(packaged ? [] : [{ dir: checkoutRoot, source: "checkout" }]),
  ];
}

module.exports = { CONTRACT, STATUS, KNOWN, DevicePlugins, DevicePluginError, defaultRoots, signedMessage, signatureValid, readManifest };
