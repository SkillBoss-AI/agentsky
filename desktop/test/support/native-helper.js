"use strict";

// Tests that write through the native helper (secure file snapshots, the authorized writer) skip with this reason
// where it is not built, instead of failing: a Linux runner, or a checkout without `npm run build:helper`.

const { helperAvailable } = require("../../src/main/helper-path");

const HELPER_MISSING = process.platform === "darwin" && helperAvailable() ? false : "the AgentSky native helper is not built (npm run build:helper, macOS only)";

module.exports = { HELPER_MISSING };
