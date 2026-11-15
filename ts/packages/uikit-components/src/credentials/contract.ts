import { z } from "zod";
import { isPublicHttpsUrl } from "@agent/spec";
import { ownSecretNames } from "./audience";

/** A host sender's `ok: false` code when the turn left the process and no
 *  response came back: the platform may already have admitted it, so the
 *  outcome is unknown, never a refusal. */
export const DELIVERY_UNCONFIRMED = "delivery_unconfirmed";

const SECRET_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const HOST = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const HEADER = /^[A-Za-z0-9-]{1,128}$/;

/** A raw value longer than this can never fit the rendered header. */
export const SECRET_VALUE_MAX_CHARS = 2000;
/** The longest header value the sandbox provider accepts once the template is rendered. */
export const RENDERED_HEADER_MAX_BYTES = 2048;

/** The UTF-8 size of the header the runtime would send: the template with
 *  the value substituted, or the value alone when the template names no slot. */
export function renderedHeaderBytes(valueTemplate: string, value: string): number {
  const rendered = valueTemplate.includes("{secret}") ? valueTemplate.split("{secret}").join(value) : value;
  return new TextEncoder().encode(rendered).length;
}

const RENDERED_TOO_LARGE = `This credential renders above ${RENDERED_HEADER_MAX_BYTES} bytes in its header, which the sandbox refuses.`;
export function renderedHeaderError(valueTemplate: string, value: string): string | null {
  return renderedHeaderBytes(valueTemplate, value) > RENDERED_HEADER_MAX_BYTES ? RENDERED_TOO_LARGE : null;
}

export const secretNameSchema = z.string().trim().min(1).max(128).regex(SECRET_NAME, "Use letters, digits and underscores, like GITHUB_TOKEN.");
export const secretHostSchema = z.string().trim().toLowerCase().regex(HOST, "Enter a public hostname, like api.github.com.")
  .refine((host) => isPublicHttpsUrl(`https://${host}`) && !host.endsWith(".localhost"), "Enter a public hostname, like api.github.com.");
export const secretHeaderSchema = z.string().trim().regex(HEADER, "Enter an HTTP header name.").transform((name) => name.toLowerCase() === "authorization" ? "Authorization" : name.toLowerCase());
export const secretValueTemplateSchema = z.string().min(1).max(256).regex(/^[\t\x20-\x7e\x80-\xff]+$/, "Use a single-line HTTP header value.");
/** A value is opaque bytes: never trimmed or otherwise changed, only refused when blank or oversized. */
export const secretValueSchema = z.string()
  .max(SECRET_VALUE_MAX_CHARS, `A credential is at most ${SECRET_VALUE_MAX_CHARS} characters.`)
  .refine((value) => value.trim().length > 0, "Enter the credential.")
  .regex(/^[\t\x20-\x7e\x80-\xff]+$/, "This credential cannot be sent as an HTTP header.");

const REQUEST_ID = /^[A-Za-z0-9_.:-]{1,128}$/;

export const secretRequestSchema = z.object({
  requestId: z.string().regex(REQUEST_ID),
  name: secretNameSchema,
  host: secretHostSchema,
  header: secretHeaderSchema.default("Authorization"),
  valueTemplate: secretValueTemplateSchema.default("Bearer {secret}"),
  reason: z.string().trim().max(500).optional(),
  /** The person whose turn asked, stamped by the platform: only they see the form, and their turns alone use what they save. */
  forUserId: z.string().trim().min(1).max(200).optional(),
  /** How that person is named to everyone else. */
  forName: z.string().trim().max(200).optional(),
});

export type SecretRequest = z.infer<typeof secretRequestSchema>;
export type SecretRequestReference = { sessionId: string; messageId: string; callId: string };

/** Everything the vault needs for one credential; the value crosses exactly once. */
export type SessionSecretInput = {
  name: string;
  host: string;
  header: string;
  valueTemplate: string;
  value: string;
};

export const sessionSecretInputSchema = z.object({
  name: secretNameSchema,
  host: secretHostSchema,
  header: secretHeaderSchema,
  valueTemplate: secretValueTemplateSchema,
  value: secretValueSchema,
}).refine((input) => renderedHeaderError(input.valueTemplate, input.value) === null, { message: RENDERED_TOO_LARGE, path: ["value"] });

/** How a stored credential is referred to in the conversation: by name and
 *  host only, never by value. */
export function vaultReference(secret: { name: string; host: string }): string {
  return `[vault secret ${secret.name} for ${secret.host}]`;
}

/** The receipt a card's answer leaves in the person's own transcript: the
 *  reference plus the request it answered, so a later reload can tell this
 *  card's answer from any other mention of the same name and host. */
export function sentReferenceKey(secret: { name: string; host: string }, requestId: string): string {
  return `${vaultReference(secret)} (request ${requestId})`;
}

/** The user turn that answers a credential request card. */
export function providedSecretMessage(request: Pick<SecretRequest, "name" | "host" | "header" | "requestId">): string {
  return `${sentReferenceKey(request, request.requestId)} Saved to Vault for ${request.host} using the ${request.header} header. The value is not in this conversation. Verify the intended request; this message does not confirm that the running session has applied the credential.`;
}

/** The names the viewer's own secrets in the conversation Vault hold: a turn uses only the secrets of the person it
 *  acts for, so another participant's secret of the same name is not the viewer's. The public secret list carries
 *  no authorization evidence for a host, so a name is all this UI may know. */
export function sessionSecretNames(secrets: ReadonlyArray<{ auth_type?: string; secret_name?: string; saved_by?: string | null }>, viewerUserId?: string | null): string[] {
  return ownSecretNames(secrets, viewerUserId);
}

/** Each listed name against the revision the Vault reports for it. The name
 *  alone cannot say whether the secret behind it is still the one a card
 *  stored: it survives a rotation to another value and another website. The
 *  revision is the Vault's own `updated_at`, which both of those change. */
export function sessionSecretRevisions(secrets: ReadonlyArray<{ auth_type?: string; secret_name?: string; updated_at?: string; saved_by?: string | null }>, viewerUserId?: string | null): Record<string, string> {
  const revisions: Record<string, string> = {};
  const own = new Set(ownSecretNames(secrets, viewerUserId));
  for (const secret of secrets) {
    if (secret.auth_type !== "environment_variable" || !secret.secret_name || !secret.updated_at || !own.has(secret.secret_name)) continue;
    if (secret.saved_by !== undefined && secret.saved_by !== viewerUserId) continue;
    revisions[secret.secret_name] = secret.updated_at;
  }
  return revisions;
}

/** What storing a credential reports back; never the value. Public Vault
 *  CRUD gives no policy-application receipt, so there is nothing more to report. */
export type StoredSessionSecret = {
  vaultName: string;
  name: string;
  host: string;
  /** The Vault's revision for what was just written, when it reports one. */
  revision?: string;
};

/** What answering a card reports on success; never the value. */
export type SecretStoreResult = {
  stored: StoredSessionSecret;
  /** Set when the host's ordinary sender accepted the reference turn. */
  delivery?: "sent";
  deliveryError?: string;
};

const RECEIPT = /\[vault secret [A-Za-z_][A-Za-z0-9_]* for [^\]\s]+\] \(request [A-Za-z0-9_.:-]+\)/g;

/** A transcript item as far as credential recovery needs it: who wrote it and
 *  the text it carries. Hosts pass their transcript items unchanged; items
 *  without a role (tool, reasoning, usage rows) are skipped. */
export type ReferenceTurn = { key: string; role?: string; parts?: ReadonlyArray<{ type: string; text?: string | null }> };

/** The answer receipts the person has already posted in this conversation
 *  (reference plus request id), read from the durable transcript so a
 *  reloaded card knows its own answer was sent. Agent-authored text and
 *  work rows never count, and a bare reference without a request id is a
 *  paste-guard mention, not a card's answer. */
export function sentSecretReferences(turns: ReadonlyArray<ReferenceTurn>): Set<string> {
  const receipts = new Set<string>();
  for (const turn of turns) {
    if (turn.role !== "user" || !turn.parts) continue;
    for (const part of turn.parts) {
      if (part.type !== "text" || typeof part.text !== "string") continue;
      for (const match of part.text.match(RECEIPT) ?? []) receipts.add(match);
    }
  }
  return receipts;
}
