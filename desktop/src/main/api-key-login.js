"use strict";

/** Validate a personal AgentSky key against both platform and desktop authority before saving it. */
async function validateApiKey({ key, api, signal, translate = (text) => text }) {
  const token = typeof key === "string" ? key.trim() : "";
  if (!/^ast_[A-Za-z0-9_-]{10,}$/.test(token) || token.length > 4096) {
    throw new Error(translate("Enter a valid AgentSky API key."));
  }
  const options = { bearerToken: token, workspace: null, signal };
  try {
    const identity = await api.request("GET", "/whoami", undefined, options);
    if (identity?.auth !== "token" || identity.restriction !== null || identity.universe?.isPersonal !== true
      || identity.account_access !== true || identity.credential_universe !== null || identity.key !== undefined
      || !Array.isArray(identity.scopes) || !identity.scopes.some((scope) => scope === "write" || scope === "admin") || typeof identity.user?.id !== "string" || !identity.user.id) {
      throw Object.assign(new Error(), { status: 403 });
    }
    await api.request("GET", "/consumer/workspaces", undefined, options);
    signal?.throwIfAborted();
    return { token, userId: identity.user.id, email: typeof identity.user.email === "string" ? identity.user.email : null, credentialSource: "api-key" };
  } catch (error) {
    if (signal?.aborted) throw signal.reason;
    if (error?.status === 409) throw new Error(translate("Sign in at agentsky.dev once to connect this account, then try your key again."));
    if (error?.status === 401) throw new Error(translate("This API key is not valid. Check it and try again."));
    if (error?.status === 403) throw new Error(translate("Use an unrestricted personal AgentSky API key with write access."));
    throw new Error(translate("AgentSky could not verify this key. Check your connection and try again."));
  }
}

/** Adds the authenticated principal to an older credential without replacing a newer login. */
async function enrichCredentialIdentity({ store, api, generation, currentGeneration, onChanged }) {
  const saved = store.read();
  if (!saved?.token || saved.userId) return false;
  try {
    const identity = await api.request("GET", "/whoami", undefined, { bearerToken: saved.token, workspace: null, signal: AbortSignal.timeout(10_000) });
    if (typeof identity?.user?.id !== "string" || !identity.user.id || currentGeneration() !== generation || store.read()?.token !== saved.token) return false;
    store.write({ ...store.read(), userId: identity.user.id });
    onChanged();
    return true;
  } catch { return false; }
}

/**
 * Whether the account itself refuses this token. One route's 401 can be about that route, and signing out wipes this
 * Mac's registration and grants, so only the identity read decides; a network failure or any other answer keeps the session.
 */
async function credentialRejected({ api, token }) {
  try {
    await api.request("GET", "/whoami", undefined, { bearerToken: token, workspace: null, signal: AbortSignal.timeout(10_000) });
    return false;
  } catch (error) {
    return error?.status === 401;
  }
}

module.exports = { validateApiKey, enrichCredentialIdentity, credentialRejected };
