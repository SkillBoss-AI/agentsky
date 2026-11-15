/** How the egress proxy presents a credential to its host: which header, rendered how. */
export type SecretInjection = { header: string; valueTemplate: string };

/** A credential recognized in pasted text, with the vault entry it suggests. */
export type SecretHint = {
  /** The credential bytes that were recognized, exactly as pasted. */
  value: string;
  /** What was recognized, for the guard's prompt. */
  kind: string;
  /** An environment-variable style name for the vault entry. */
  suggestedName: string;
  /** The host the credential is issued for, when its format says so. */
  suggestedHost: string | null;
  /** The header form this credential is sent as, or null when the vault cannot
   *  deliver it as a request header (a signing key, a key pair, a query-string key). */
  injection: SecretInjection | null;
  /** The format is shared with self-hosted deployments, so `suggestedHost`
   *  is the hosted service's address only once the user confirms it. */
  hostAmbiguous: boolean;
};

type TokenFormat = {
  kind: string;
  name: string;
  host: string | null;
  injection: SecretInjection | null;
  pattern: RegExp;
  hostAmbiguous?: boolean;
};

const BEARER_HEADER: SecretInjection = { header: "Authorization", valueTemplate: "Bearer {secret}" };

const END = "(?![A-Za-z0-9_-])";

const TOKEN_FORMATS: readonly TokenFormat[] = [
  { kind: "Anthropic API key", name: "ANTHROPIC_API_KEY", host: "api.anthropic.com", injection: { header: "x-api-key", valueTemplate: "{secret}" }, pattern: new RegExp(`\\bsk-ant-[A-Za-z0-9_-]{20,}${END}`) },
  { kind: "OpenRouter API key", name: "OPENROUTER_API_KEY", host: "openrouter.ai", injection: BEARER_HEADER, pattern: new RegExp(`\\bsk-or-v1-[A-Za-z0-9_-]{20,}${END}`) },
  { kind: "OpenAI API key", name: "OPENAI_API_KEY", host: "api.openai.com", injection: BEARER_HEADER, pattern: new RegExp(`\\bsk-(?:proj|svcacct)-[A-Za-z0-9_-]{20,}${END}`) },
  { kind: "API key", name: "API_KEY", host: null, injection: BEARER_HEADER, pattern: new RegExp(`\\bsk-(?!ant-|or-v1-|proj-|svcacct-)[A-Za-z0-9_-]{20,}${END}`) },
  { kind: "GitHub token", name: "GITHUB_TOKEN", host: "api.github.com", injection: BEARER_HEADER, pattern: new RegExp(`\\b(?:gh[opsur]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})${END}`), hostAmbiguous: true },
  { kind: "GitLab token", name: "GITLAB_TOKEN", host: "gitlab.com", injection: { header: "PRIVATE-TOKEN", valueTemplate: "{secret}" }, pattern: new RegExp(`\\bglpat-[A-Za-z0-9_-]{20,}${END}`), hostAmbiguous: true },
  { kind: "Slack token", name: "SLACK_TOKEN", host: "slack.com", injection: BEARER_HEADER, pattern: new RegExp(`\\bxox[abeprs]-[A-Za-z0-9-]{10,}${END}`) },
  { kind: "Stripe key", name: "STRIPE_SECRET_KEY", host: "api.stripe.com", injection: BEARER_HEADER, pattern: new RegExp(`\\b[sr]k_(?:live|test)_[A-Za-z0-9]{16,}${END}`) },
  { kind: "AWS access key", name: "AWS_ACCESS_KEY_ID", host: null, injection: null, pattern: new RegExp(`\\b(?:AKIA|ASIA)[0-9A-Z]{16}${END}`) },
  { kind: "Google API key", name: "GOOGLE_API_KEY", host: null, injection: null, pattern: new RegExp(`\\bAIza[0-9A-Za-z_-]{35}${END}`) },
  { kind: "private key", name: "PRIVATE_KEY", host: null, injection: null, pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/ },
];

const BEARER = /\bBearer\s+([A-Za-z0-9._~+/=-]{20,})(?![A-Za-z0-9._~+/=-])/i;

const LABELED = /\b(password|passwd|pwd|passphrase|secret|token|api[_ -]?key|access[_ -]?key|client[_ -]?secret)\b\s*[:=]\s*["']?([^\s"']{6,})/i;

const LABELED_CREDENTIALS: Record<string, { name: string; injection: SecretInjection | null }> = {
  password: { name: "PASSWORD", injection: null },
  passwd: { name: "PASSWORD", injection: null },
  pwd: { name: "PASSWORD", injection: null },
  passphrase: { name: "PASSPHRASE", injection: null },
  secret: { name: "SECRET", injection: null },
  clientsecret: { name: "CLIENT_SECRET", injection: null },
  token: { name: "TOKEN", injection: BEARER_HEADER },
  apikey: { name: "API_KEY", injection: BEARER_HEADER },
  accesskey: { name: "ACCESS_KEY", injection: BEARER_HEADER },
};

function looksLikeCredential(value: string): boolean {
  const classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((c) => c.test(value)).length;
  return value.length >= 16 || (value.length >= 8 && classes >= 2);
}

/** Recognizes the first credential in text the user pasted into the
 *  composer, reading left to right, or null when the text carries none.
 *  Well-known token formats are recognized wherever they sit; a generic
 *  `label: value` pair only when the value has the shape of a credential.
 *  A bearer-style token carries the header form the vault can deliver; a
 *  password, signing key or key pair carries none and can only be kept out. */
export function detectPastedSecret(text: string): SecretHint | null {
  const known: Candidate[] = [];
  for (const format of TOKEN_FORMATS) {
    const match = format.pattern.exec(text);
    if (match) known.push({ index: match.index, end: match.index + match[0].length, hint: { value: match[0], kind: format.kind, suggestedName: format.name, suggestedHost: format.host, injection: format.injection, hostAmbiguous: format.hostAmbiguous === true } });
  }
  const generic: Candidate[] = [];
  const bearer = BEARER.exec(text);
  if (bearer) generic.push({ index: bearer.index, end: bearer.index + bearer[0].length, hint: { value: bearer[1], kind: "bearer token", suggestedName: "BEARER_TOKEN", suggestedHost: null, injection: BEARER_HEADER, hostAmbiguous: false } });
  const labeled = LABELED.exec(text);
  if (labeled && looksLikeCredential(labeled[2])) {
    const named = LABELED_CREDENTIALS[labeled[1].toLowerCase().replace(/[_ -]/g, "")] ?? { name: "SECRET", injection: null };
    generic.push({ index: labeled.index, end: labeled.index + labeled[0].length, hint: { value: labeled[2], kind: labeled[1].toLowerCase(), suggestedName: named.name, suggestedHost: null, injection: named.injection, hostAmbiguous: false } });
  }
  const wrapsKnown = (candidate: Candidate) => known.some((token) => token.index >= candidate.index && token.end <= candidate.end);
  let best: Candidate | null = null;
  for (const candidate of [...known, ...generic.filter((candidate) => !wrapsKnown(candidate))]) {
    if (best === null || candidate.index < best.index) best = candidate;
  }
  return best === null ? null : best.hint;
}

type Candidate = { index: number; end: number; hint: SecretHint };

/** Services whose credential header and destination are already known. */
export const secretServices = TOKEN_FORMATS.filter((format) => format.host && format.injection).map(({ kind, name, host, injection, hostAmbiguous }) => ({ label: kind, name, host: host!, injection: injection!, hostAmbiguous: hostAmbiguous === true }));

/** Known formats anywhere in an opaque value, including a prefixed Bearer value. */
export function detectSecretServices(value: string) {
  return secretServices.filter(service => TOKEN_FORMATS.some(format => format.name === service.name && format.pattern.test(value)));
}
