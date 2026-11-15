"use strict";

/**
 * The interface the windows show comes from the @agentsky/desktop-ui package:
 * its dist/ holds the pages, served under app://agentsky/ (app-protocol.js).
 * The package and this shell meet at the bridge the preloads expose
 * (docs/shell-contract.md); SHELL_CONTRACT is that document's version, and a
 * package built against another version is refused at startup rather than
 * left to fail on a missing call.
 */

const SHELL_CONTRACT = 10;

function loadUiPackage(load = () => require("@agentsky/desktop-ui")) {
  const ui = load();
  if (ui.shellContract !== SHELL_CONTRACT) {
    throw new Error(`@agentsky/desktop-ui ${ui.version} speaks shell contract ${ui.shellContract}; this app speaks ${SHELL_CONTRACT}`);
  }
  return ui;
}

module.exports = { SHELL_CONTRACT, loadUiPackage };
