"use strict";

/**
 * Who pays for a turn run on this Mac. The Mac has no database, so it cannot call ast-db's `resolveTurnRunner`; this is
 * that rule for this executor, and `ts/packages/ast-db/src/turn-payer.test.ts` fails if the two ever disagree.
 *
 * Order: the plan signed in on this Mac, then the wallet where the credential can reach it, else stop and say why.
 */
function resolveMacTurnRunner({ planReady, walletReachable }) {
  if (planReady) return { payer: "account", reason: "local_plan" };
  if (walletReachable) return { payer: "wallet", reason: "fallback_wallet" };
  return { payer: "stop", reason: "no_runner" };
}

module.exports = { resolveMacTurnRunner };
