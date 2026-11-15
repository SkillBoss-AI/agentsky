"use strict";

// What the app's shell needs to know about this package: where the built
// pages are and which shell contract they speak (desktop/docs/shell-contract.md).

const path = require("node:path");

const { version, agentsky } = require("./package.json");

module.exports = {
  version,
  shellContract: agentsky.shellContract,
  dist: path.join(__dirname, "dist"),
};
