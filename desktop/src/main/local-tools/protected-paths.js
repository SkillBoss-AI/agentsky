"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const comparisonKey = (value) => value.normalize("NFC").toLocaleLowerCase("en-US");
const inside = (candidate, parent) => {
  const childKey = comparisonKey(candidate);
  const parentKey = comparisonKey(parent);
  const prefix = parentKey.endsWith(path.sep) ? parentKey : `${parentKey}${path.sep}`;
  return childKey === parentKey || childKey.startsWith(prefix);
};
// Full Disk Access (asked for the WeChat reader) opens these stores to the app, so a lent folder must not reach them.
let blockedFoldersReader = () => [];

let appCredentialFile = null;

/** The app supplies the current user-chosen blocked folders; built-in protection is always retained. */
function setBlockedFoldersReader(read) { blockedFoldersReader = read; }

/** The app supplies its own sign-in file (`<userData>/auth.json`), which a Dev or QA profile keeps outside the installed app's folder. */
function setAppCredentialFile(file) { appCredentialFile = typeof file === "string" && path.isAbsolute(file) ? file : null; }

const blockedRoots = () => {
  const home = os.homedir();
  const library = path.join(home, "Library");
  const support = path.join(library, "Application Support");
  return [
    ...blockedFoldersReader().filter((folder) => typeof folder === "string" && path.isAbsolute(folder)).flatMap(spellings),
    ...(appCredentialFile ? spellings(appCredentialFile) : []),
    path.join(support, "AgentSky", "auth.json"),
    path.join(home, ".ssh"),
    path.join(home, ".claude"),
    path.join(home, ".codex"),
    path.join(home, ".aws"),
    path.join(home, ".config", "gh"),
    path.join(home, ".netrc"),
    path.join(home, ".gnupg"),
    path.join(support, "Google", "Chrome"),
    path.join(support, "Arc"),
    path.join(support, "Firefox"),
    path.join(library, "LaunchAgents"),
    path.join(library, "Keychains"),
    path.join("/", "Library", "Keychains"),
    path.join(library, "Application Support", "com.apple.TCC"),
    path.join(library, "Application Support", "AddressBook"),
    path.join(library, "Messages"),
    path.join(library, "Mail"),
    path.join(library, "Safari"),
    path.join(library, "Cookies"),
    path.join(library, "Calendars"),
    path.join(library, "Group Containers", "group.com.apple.notes"),
    path.join(library, "Containers", "com.tencent.xinWeChat"),
    path.join(library, "Group Containers", "5A4RE8SF68.com.tencent.xinWeChat"),
  ];
};
const PROTECTED_NAMES = ["com.apple.tcc", "com.tencent.xinwechat"];

/** The path as written and, when it exists, as it resolves through symbolic links. */
function spellings(value) {
  const written = path.resolve(value);
  try {
    const real = fs.realpathSync.native(written);
    return real === written ? [written] : [written, real];
  } catch {
    return [written];
  }
}

function isProtectedRoot(root) {
  return spellings(root).some((candidate) => blockedRoots().some((item) => inside(candidate, item))
    || candidate.split(path.sep).some((item) => PROTECTED_NAMES.some((name) => comparisonKey(item) === name || comparisonKey(item).endsWith(`.${name}`))));
}

function protectedPathsWithin(root) {
  const found = new Set();
  for (const candidate of spellings(root)) {
    for (const item of blockedRoots()) if (inside(item, candidate)) found.add(path.relative(candidate, item));
  }
  return [...found];
}

module.exports = { setBlockedFoldersReader, setAppCredentialFile, isProtectedRoot, protectedPathsWithin };
