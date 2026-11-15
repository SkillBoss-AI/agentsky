"use strict";

const { resolveMacTurnRunner } = require("../shared/turn-runner.cjs");

/** Off until a real-plan canary has run on a Mac (RFC-0181's release gate). Off, imported API keys keep their wallet preference. */
function macTurnRunnerRuleOn(env = process.env) {
  return env.AGENTSKY_MAC_TURN_RUNNER === "1";
}

/** The existing local account pays first for browser sign-in, then the available platform wallet. */
async function macTurnRunnerFor({ keyBacked, walletReachable = keyBacked, planReady, env = process.env }) {
  if (!macTurnRunnerRuleOn(env) && keyBacked) return { payer: "wallet", reason: "sign_in_method" };
  if (!macTurnRunnerRuleOn(env) && !walletReachable) return { payer: "account", reason: "sign_in_method" };
  return resolveMacTurnRunner({ planReady: await planReady(), walletReachable });
}

module.exports = { macTurnRunnerRuleOn, macTurnRunnerFor };
