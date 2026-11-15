"use strict";

const path = require("node:path");

function applicationResource(app, name, packagedRoot = process.resourcesPath) {
  const root = app.isPackaged ? packagedRoot : path.join(__dirname, "..", "..", "resources");
  return path.join(root, name);
}

module.exports = { applicationResource };
