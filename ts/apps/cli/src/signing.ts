// Signing: ask someone to sign a document and read what they signed
// (/v1/signing-requests), served by ast-agent-use. Nothing here can sign.
import { readFileSync, writeFileSync } from "node:fs";
import { api, apiBytes } from "./api.js";

export type SignatureRecord = {
  signature_id: string; printed_name: string; signature_image: string | null; typed_name: string | null; proof: string; read_proof: string; email: string; legal_name: string | null; accepted_at: string; time_zone: string;
  ip: string | null; version: string; read_version: string; doc_hash: string; consent: string;
};

export type SignRequest = {
  id: string; title: string; status: string; access: string; mark: string; proof: string; requester: string | null; link_id: string | null; signer: { name: string; email: string; legal_name: string | null } | null;
  document: { version: string; hash: string }; source?: { artifact_id: string; version: number; sha256: string } | null; signing_url: string; replaces: string | null; replaced_by: string | null;
  created_at: string; expires_at: string; signature: SignatureRecord | null; block_html?: string;
};

export type RequestOptions = { title: string; artifact?: string; artifactVersion?: string; signerName?: string; signerEmail?: string; link?: boolean; mark?: string; proof?: string; legalName?: string; replaces?: string; expiresInDays?: string };

function signedText(file: string | undefined, opts: RequestOptions) {
  if (file && opts.artifact) throw new Error("Give a file or --artifact, not both.");
  if (opts.artifact) {
    const version = Number(opts.artifactVersion);
    if (!Number.isSafeInteger(version) || version < 1) throw new Error("--artifact needs --artifact-version with the version to sign.");
    return { source: { artifact_id: opts.artifact, version } };
  }
  if (!file) throw new Error("Give the Markdown file to sign, or --artifact and --artifact-version.");
  return { document: readFileSync(file, "utf8") };
}

/** Asks a named person, or anyone holding a link, to sign the Markdown in `file`, or one version of an artifact. */
export async function requestSignature(file: string | undefined, opts: RequestOptions): Promise<SignRequest> {
  if (!opts.link && !(opts.signerName && opts.signerEmail)) throw new Error("Give --signer-name and --signer-email, or --link so anyone with the link can sign.");
  if (opts.link && (opts.signerName || opts.signerEmail)) throw new Error("A link has no named signer: leave out --signer-name and --signer-email.");
  return api("POST", "/signing-requests", {
    title: opts.title,
    ...signedText(file, opts),
    ...(opts.link
      ? { access: "link", ...(opts.legalName ? { legal_name: opts.legalName } : {}) }
      : { signer: { name: opts.signerName, email: opts.signerEmail, ...(opts.legalName ? { legal_name: opts.legalName } : {}) } }),
    ...(opts.mark ? { mark: opts.mark } : {}),
    ...(opts.proof ? { proof: opts.proof } : {}),
    ...(opts.replaces ? { replaces: opts.replaces } : {}),
    ...(opts.expiresInDays ? { expires_in_days: Number(opts.expiresInDays) } : {}),
  });
}

/** This workspace's requests. */
export async function listRequests(query: { status?: string; limit?: string; cursor?: string; link?: string }): Promise<{ data: SignRequest[]; next_cursor: string | null }> {
  const params = new URLSearchParams();
  if (query.status) params.set("status", query.status);
  if (query.limit) params.set("limit", query.limit);
  if (query.cursor) params.set("cursor", query.cursor);
  if (query.link) params.set("link", query.link);
  return api("GET", `/signing-requests${params.size ? `?${params}` : ""}`);
}

/** One request and its signature record. */
export async function readRequest(id: string): Promise<SignRequest> {
  return api("GET", `/signing-requests/${encodeURIComponent(id)}`);
}

/** The document exactly as it is to be signed or was signed. */
export async function readDocument(id: string): Promise<{ title: string; body: string; version: string; hash: string }> {
  return api("GET", `/signing-requests/${encodeURIComponent(id)}/document`);
}

/** Saves the signed document and its record as a PDF. */
export async function saveCopy(id: string, file: string): Promise<void> {
  const { bytes } = await apiBytes("GET", `/signing-requests/${encodeURIComponent(id)}/copy`);
  writeFileSync(file, bytes);
}

/** Withdraws a request nobody has signed. */
export async function cancelRequest(id: string): Promise<SignRequest> {
  return api("POST", `/signing-requests/${encodeURIComponent(id)}/cancel`);
}

/** A request in a few lines: what, for whom, where it stands and where to sign or what was signed. */
export function renderRequest(request: SignRequest): string {
  const who = request.signer ? `for ${request.signer.name} <${request.signer.email}>` : "for anyone with the link";
  const head = `${request.id}  ${request.status}  ${request.title} (version ${request.document.version}) ${who}`;
  if (request.signature) return `${head}\n  signed by ${request.signature.printed_name} at ${request.signature.accepted_at}, signature ${request.signature.signature_id}, sha256 ${request.signature.doc_hash}`;
  return request.status === "pending" ? `${head}\n  ${request.signer?.name ?? "They"} signs here, in their own browser: ${request.signing_url}` : head;
}
