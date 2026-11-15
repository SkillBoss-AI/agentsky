"use strict";

/**
 * Brings a person's skills and global instructions to their account the first time they sign in on this Mac, so
 * their cloud agents can use them. It runs only after a sign-in, because the sign-in screen is what says it happens;
 * a Mac already signed in never starts one on launch. Keys are never part of it, and what the account already holds
 * stays. It runs as the first config sync, so later ones know what it sent. A run that fails is not recorded, so the next sign-in tries again.
 */
async function importOnFirstSignIn({ userId, settings, allowed, run }) {
  if (!userId || !allowed()) return false;
  const imported = settings.read().setupImportedFor ?? [];
  if (imported.includes(userId)) return false;
  await run({ steps: ["import"], syncAs: userId });
  settings.write({ setupImportedFor: [...imported, userId] });
  return true;
}

/**
 * Runs that import once per sign-in as soon as the account is known. A browser sign-in returns its credential before
 * the account id, which arrives from a later identity read, so `signedIn` alone may have nothing to run for yet.
 */
function firstSignInImport({ userId, settings, allowed, run, onFinished, onFailed }) {
  let waiting = false;
  const attempt = () => {
    const id = userId();
    if (!waiting || !id) return;
    waiting = false;
    void importOnFirstSignIn({ userId: id, settings, allowed, run }).then(onFinished, onFailed);
  };
  return {
    signedIn() {
      waiting = true;
      attempt();
    },
    identified: attempt,
  };
}

module.exports = { firstSignInImport, importOnFirstSignIn };
