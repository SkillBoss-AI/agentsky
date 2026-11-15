"use strict";

// Checks a Mac release before .github/workflows/mac-release.yml spends a macOS runner on it, and stamps the feed file.
//
//   node scripts/mac-release-check.js --mode <dry-run|sign|publish|rollback> --sha <40-hex> [--to <version>]
//       exit 1, listing every missing secret, when the mode cannot run; nothing is faked when a secret is absent
//   node scripts/mac-release-check.js --stamp <dist/latest-mac.yml> --sha <40-hex>
//       adds the release SHA to the feed file electron-builder wrote, and checks its version is package.json's
//
// Modes: dry-run builds unsigned and publishes nothing; sign also signs with the Developer ID certificate and
// notarizes with an App Store Connect API key; publish also uploads the ZIPs and latest-mac.yml to the update feed;
// rollback points the feed's latest-mac.yml back at a version it already holds.

const fs = require("node:fs");
const path = require("node:path");
const BRAND = require("../brand");

/** What each mode needs, by the secret's name in the repository (and the `mac-release` environment). */
const NEEDS = {
  "dry-run": [],
  sign: ["MAC_CSC_LINK", "MAC_CSC_KEY_PASSWORD", "APPLE_API_KEY_P8", "APPLE_API_KEY_ID", "APPLE_API_ISSUER"],
  publish: ["MAC_CSC_LINK", "MAC_CSC_KEY_PASSWORD", "APPLE_API_KEY_P8", "APPLE_API_KEY_ID", "APPLE_API_ISSUER", "MAC_FEED_BUCKET", "MAC_FEED_ENDPOINT", "MAC_FEED_ACCESS_KEY_ID", "MAC_FEED_SECRET_ACCESS_KEY"],
  rollback: ["MAC_FEED_BUCKET", "MAC_FEED_ENDPOINT", "MAC_FEED_ACCESS_KEY_ID", "MAC_FEED_SECRET_ACCESS_KEY"],
};

const SHA = /^[0-9a-f]{40}$/;
const VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

/** The problems that stop `mode` from running; empty when it can. */
function releaseProblems({ mode, sha, to = null, env = process.env, version = require("../package.json").version }) {
  const problems = [];
  if (!Object.hasOwn(NEEDS, mode)) return [`unknown mode "${mode}"; use ${Object.keys(NEEDS).join(", ")}`];
  if (mode !== "rollback" && !SHA.test(String(sha ?? ""))) problems.push("the release SHA must be a full 40-character commit id");
  if (mode !== "rollback" && !VERSION.test(version)) problems.push(`package.json version ${version} is not a release version`);
  if (mode === "rollback" && !VERSION.test(String(to ?? ""))) problems.push("rollback needs --to <version>, a version the feed already holds");
  const missing = NEEDS[mode].filter((name) => !String(env[name] ?? "").trim());
  if (missing.length) problems.push(`missing secrets (PENDING until the owner adds them to the mac-release environment): ${missing.join(", ")}`);
  if (!/^https:\/\//.test(BRAND.updateFeed)) problems.push(`brand.json updateFeed ${BRAND.updateFeed} is not https`);
  return problems;
}

/** `text` (a latest-mac.yml) with `releaseSha` set; throws when its version is not `version`. electron-updater ignores keys it does not know. */
function stampFeed(text, { sha, version }) {
  if (!SHA.test(String(sha ?? ""))) throw new Error("the release SHA must be a full 40-character commit id");
  const found = /^version: ['"]?([^'"\n]+)['"]?$/m.exec(text)?.[1];
  if (found !== version) throw new Error(`latest-mac.yml is for ${found ?? "no version"}, not ${version}`);
  const kept = text.split("\n").filter((line) => !line.startsWith("releaseSha:")).join("\n").replace(/\n*$/, "\n");
  return `${kept}releaseSha: ${sha}\n`;
}

function arg(argv, name) {
  const at = argv.indexOf(name);
  return at >= 0 ? argv[at + 1] : undefined;
}

function main(argv) {
  const sha = arg(argv, "--sha");
  const stamp = arg(argv, "--stamp");
  if (stamp) {
    const file = path.resolve(stamp);
    fs.writeFileSync(file, stampFeed(fs.readFileSync(file, "utf8"), { sha, version: require("../package.json").version }));
    console.log(`Stamped ${path.basename(file)} with ${sha}.`);
    return 0;
  }
  const mode = arg(argv, "--mode") ?? "dry-run";
  const problems = releaseProblems({ mode, sha, to: arg(argv, "--to") });
  for (const problem of problems) console.log(`::error::${problem}`);
  if (!problems.length) console.log(`The ${mode} release of ${sha ?? arg(argv, "--to")} can run.`);
  return problems.length ? 1 : 0;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));

module.exports = { NEEDS, releaseProblems, stampFeed };
