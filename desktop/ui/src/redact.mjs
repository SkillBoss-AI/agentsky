const HIDDEN = "[redacted]";
const PLAN_LOGIN = /model-subscriptions\/(?:[^\s"'`/?]+\/)?logins\/[^\s"'`/?]+\/code|submit_model_subscription_login_code/;

/** Removes credentials from tool activity, arguments, results and their copied representations. */
export function redactText(value) {
  const text = String(value);
  return (PLAN_LOGIN.test(text) ? text.replace(/(\bcode\\?["']?\s*[=:]\s*)(\\?["']?)(?:\\.|[^"'\\\s])*/g, `$1$2${HIDDEN}`) : text)
    .replace(/(\bcredentials?\\?["']?\s*[=:]\s*\\?["'])(?:\\.|[^"'\\])*/gi, `$1${HIDDEN}`)
    .replace(/(\bcredentials?\s*[=:]\s*)(?!\\?["'])[^\s"';&]+/gi, `$1${HIDDEN}`)
    .replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----/g, HIDDEN)
    .replace(/\b(?:asp_|ast_|sk-|ghp_|github_pat_)[A-Za-z0-9_-]{8,}/g, HIDDEN)
    .replace(/(\b(?:Bearer|Basic)\s+)[A-Za-z0-9_+./=-]+/gi, `$1${HIDDEN}`)
    .replace(/(\bACTL_PERSONAL_CONTEXT\s*=\s*["']?)(?!\$)[^\s"';&]+/g, `$1${HIDDEN}`)
    .replace(/(\bX-Personal-Context["']?\s*:\s*["']?)(?!\$)[^\s"',;&}\]]+/gi, `$1${HIDDEN}`)
    .replace(/((?:password|passwd|api[_-]?key|(?:access|refresh)[_-]?token|client[_-]?secret|token|secret)\s*[=:]\s*["']?)[^\s"';&]+/gi, `$1${HIDDEN}`);
}

/** Redacts nested tool payloads while preserving non-secret data and structure. */
export function redactValue(value, inPlanLogin = false) {
  if (typeof value === "string") return redactText(value);
  if (Array.isArray(value)) return value.map((entry) => redactValue(entry, inPlanLogin));
  if (value && typeof value === "object") {
    const planLogin = inPlanLogin || "login_id" in value || Object.values(value).some((entry) => typeof entry === "string" && PLAN_LOGIN.test(entry));
    return Object.fromEntries(Object.entries(value).map(([key, entry]) =>
      [key, /^(?:authorization|password|passwd|api[_-]?key|(?:access|refresh)[_-]?token|client[_-]?secret|token|secret|credentials?|(?:x[_-]|actl[_-])?personal[_-]?context)$/i.test(key) || (planLogin && key === "code") ? HIDDEN : redactValue(entry, planLogin)]));
  }
  return value;
}
