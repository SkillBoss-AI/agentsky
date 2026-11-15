"use strict";

// Writes src/web-messages-zh.json from the web's Chinese dictionary, so the
// Mac app's interface reads the same translations as agentsky.dev and builds
// from desktop/ alone (the signing repository holds only this folder).
//
// Source: ts/apps/agent-use/src/lib/marketing-messages/zh.json
//
//   node scripts/sync-web-messages.js          write the file
//   node scripts/sync-web-messages.js --check  exit 1 if it is out of date

const fs = require("node:fs");
const path = require("node:path");

const ui = path.join(__dirname, "..");
const SOURCE = path.join(ui, "..", "..", "ts", "apps", "agent-use", "src", "lib", "marketing-messages", "zh.json");
const OUTPUT = path.join(ui, "src", "web-messages-zh.json");

function render() {
  return `${JSON.stringify(JSON.parse(fs.readFileSync(SOURCE, "utf8")), null, 2)}\n`;
}

function main() {
  if (!fs.existsSync(SOURCE)) {
    console.log("sync-web-messages: no web app beside this checkout; keeping the committed dictionary.");
    return;
  }
  const next = render();
  const current = fs.existsSync(OUTPUT) ? fs.readFileSync(OUTPUT, "utf8") : "";
  if (process.argv.includes("--check")) {
    if (next !== current) {
      console.error("web-messages-zh.json is out of date with the web's dictionary. Run: npm run sync:web");
      process.exit(1);
    }
    return;
  }
  if (next !== current) fs.writeFileSync(OUTPUT, next);
  console.log(`sync-web-messages: ${next === current ? "up to date" : "wrote"} ${path.relative(ui, OUTPUT)}`);
}

if (require.main === module) main();

module.exports = { render, SOURCE, OUTPUT };
