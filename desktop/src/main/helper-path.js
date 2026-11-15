"use strict";

const fs = require("node:fs");
const path = require("node:path");

/** Where the native helper is: beside the packaged app's resources, else where `npm run build:helper` writes it. */
function helperPath() {
  const packaged = path.join(process.resourcesPath || "", "agentsky-helper");
  if (fs.existsSync(packaged)) return packaged;
  return path.join(__dirname, "..", "..", "native", "agentsky-helper");
}

/** False in a build without the helper (its sources are not in the open-source export): what needs it says so. */
function helperAvailable() {
  return fs.existsSync(helperPath());
}

module.exports = { helperPath, helperAvailable };
