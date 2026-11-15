import { detectPastedSecret } from "./rich-text.mjs";

/// An agent's request for a credential (`request_secret`), as the web's card
/// reads it (`ts/packages/uikit-components/src/credentials/contract.ts`): the
/// same validation, the same reference turn, and the same receipt a reload
/// recognises. The value itself never passes through here.

const SECRET_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const HOST = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const HEADER = /^[A-Za-z0-9-]{1,128}$/;
const REQUEST_ID = /^[A-Za-z0-9_.:-]{1,128}$/;
const HEADER_TEXT = /^[\t\x20-\x7e\x80-\xff]+$/;
const PRIVATE_HOST = /(?:^|\.)(?:localhost|local|internal|test|example|invalid)$|^(?:\d+\.){3}\d+$/;
const VALUE_MAX_CHARS = 2000;
const HEADER_MAX_BYTES = 2048;

/** The credential request a tool call makes, or null when the call is not a well-formed one for this card. */
export function secretRequestOf(item) {
  if (item?.kind !== "tool" || item.name !== "request_secret") return null;
  const args = item.args ?? {};
  const text = (value) => (typeof value === "string" ? value.trim() : "");
  const requestId = text(args.requestId);
  const name = text(args.name);
  const host = text(args.host).toLowerCase();
  const rawHeader = text(args.header) || "Authorization";
  const valueTemplate = typeof args.valueTemplate === "string" && args.valueTemplate ? args.valueTemplate : "Bearer {secret}";
  const reason = text(args.reason);
  if (!REQUEST_ID.test(requestId) || requestId !== item.callId) return null;
  if (!SECRET_NAME.test(name) || name.length > 128) return null;
  if (!HOST.test(host) || PRIVATE_HOST.test(host)) return null;
  if (!HEADER.test(rawHeader) || valueTemplate.length > 256 || !HEADER_TEXT.test(valueTemplate) || reason.length > 500) return null;
  const header = rawHeader.toLowerCase() === "authorization" ? "Authorization" : rawHeader.toLowerCase();
  // The person whose turn asked, stamped by the platform: only they get the form (web-credential-audience.mjs).
  const forUserId = text(args.forUserId).slice(0, 200);
  const forName = text(args.forName).slice(0, 200);
  return { requestId, name, host, header, valueTemplate, ...(reason ? { reason } : {}), ...(forUserId ? { forUserId } : {}), ...(forName ? { forName } : {}) };
}

/** The receipt a card's answer leaves in the person's transcript: the vault reference plus the request it answered. */
export function secretReceipt(request) {
  return `[vault secret ${request.name} for ${request.host}] (request ${request.requestId})`;
}

/** The message that answers a credential request: the receipt and where the value went, never the value. */
export function providedSecretMessage(request) {
  return `${secretReceipt(request)} Saved to Vault for ${request.host} using the ${request.header} header. The value is not in this conversation. Verify the intended request; this message does not confirm that the running session has applied the credential.`;
}

/** Whether a message the person sent later answers this request. */
export function secretAnswered(request, later) {
  const receipt = secretReceipt(request);
  return later.some((entry) => entry.kind === "user" && typeof entry.text === "string" && entry.text.includes(receipt));
}

/** Why a typed value cannot be saved for this request, or null when it can. */
export function secretValueProblem(request, value) {
  if (typeof value !== "string" || !value.trim()) return "Enter the secret.";
  if (value.length > VALUE_MAX_CHARS) return `A secret is at most ${VALUE_MAX_CHARS} characters.`;
  if (!HEADER_TEXT.test(value)) return "This secret cannot be sent as an HTTP header.";
  const found = detectPastedSecret(value);
  if (found?.suggestedHost && found.suggestedHost !== request.host && !found.hostAmbiguous) {
    return `This looks like a ${found.kind}, which only works with ${found.suggestedHost}. This request would send it to ${request.host} instead, so it was not saved.`;
  }
  if (value !== value.trim() || (found && found.value !== value)) return "Enter only the secret itself, without surrounding spaces, a Bearer prefix, quotes or a label.";
  const rendered = request.valueTemplate.includes("{secret}") ? request.valueTemplate.split("{secret}").join(value) : value;
  if (new TextEncoder().encode(rendered).length > HEADER_MAX_BYTES) return `This secret renders above ${HEADER_MAX_BYTES} bytes in its header, which the sandbox refuses.`;
  return null;
}
