"use strict";

// The closed implementations that still live in this tree (Computer History, dictation, Mac app access, the WeChat
// reader, the CRM plugin, the native helper's sources) as a test of the open app sees them. The open-source export
// leaves them out (scripts/open-source/packages.json, `exclude`); there a test that needs one skips with SKIP_WITHOUT.

const fs = require("node:fs");
const path = require("node:path");

const SKIP_WITHOUT = "this checkout has no closed implementations (the open-source export leaves them out)";
const NATIVE = path.join(__dirname, "..", "..", "native");

module.exports = {
  SKIP_WITHOUT,
  /** A source file of the native helper, or null where the export left the helper's sources out. */
  nativeSource: (name) => (fs.existsSync(path.join(NATIVE, name)) ? path.join(NATIVE, name) : null),
};
