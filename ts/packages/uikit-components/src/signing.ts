/**
 * The one shape of an electronic signature: the sign request, the signature
 * record and the stamp. Dependency-free, so a server, a page and an artifact
 * block all read the same rules. The contract is written down in
 * `docs/asteroids/architecture/signing.md`.
 */

export const SIGNING_STATUSES = ["pending", "signed", "cancelled", "replaced", "expired"] as const;
export type SigningStatus = (typeof SIGNING_STATUSES)[number];

export const SIGNING_ACCESS = ["named", "link"] as const;
/** `named`: one person. `link`: anyone with the address proves an email and signs their own copy. */
export type SigningAccess = (typeof SIGNING_ACCESS)[number];

export const SIGNING_MARKS = ["typed", "drawn"] as const;
/** How the signature is made. */
export type SigningMark = (typeof SIGNING_MARKS)[number];

export const SIGNING_PROOFS = ["email_code", "account"] as const;
/** What proves the signer: a one-time code to their address (a matching login also counts), or a login only. */
export type SigningProof = (typeof SIGNING_PROOFS)[number];

/** One completed signature. It never changes; a new document version needs a new signature. */
export type SignatureRecord = {
  signature_id: string;
  printed_name: string;
  signature_image: string | null;
  typed_name: string | null;
  proof: SigningProof;
  read_proof: "scrolled" | "none";
  email: string;
  legal_name: string | null;
  accepted_at: string;
  time_zone: string;
  ip: string | null;
  version: string;
  read_version: string;
  doc_hash: string;
  consent: string;
};

/** A request that one named person sign one version of one document. */
export type SignRequest = {
  id: string;
  title: string;
  status: SigningStatus;
  access: SigningAccess;
  mark: SigningMark;
  proof: SigningProof;
  /** Who the signer is told is asking: the workspace or person behind the key that asked. */
  requester: string | null;
  /** Null on a link until someone opens it: each person who does signs a request of their own. */
  signer: { name: string; email: string; legal_name: string | null } | null;
  /** The link this request was made from. */
  link_id: string | null;
  document: { version: string; hash: string };
  /** The artifact version the document was frozen from; the signed text does not follow later versions. */
  source: { artifact_id: string; version: number; sha256: string } | null;
  signing_url: string;
  replaces: string | null;
  replaced_by: string | null;
  created_at: string;
  expires_at: string;
  signature: SignatureRecord | null;
};

/** What a stamp shows. A stamp with no `signedAt` is a preview. `drawing` is what the signer drew; with none the name is the signature. */
export type StampFacts = {
  name: string;
  drawing: string | null;
  company?: string | null;
  signedAt?: string | null;
  timeZone?: string | null;
  signatureId?: string | null;
};

export const SIGNING_COPY = {
  stampTitle: "Signed electronically",
  action: "Accept and sign",
  agree: "I agree to use electronic records and signatures.",
  adopt: "By selecting Accept and sign, I agree that what I drew is my electronic signature on this document.",
  adoptTyped: "By selecting Finish, I agree that the name I typed is my electronic signature on this document.",
  drawingRequired: "Sign with your finger or mouse.",
} as const;

/** The words a signer accepted, kept on the record. */
export function signingConsent(mark: SigningMark): string {
  return `${SIGNING_COPY.agree} ${mark === "typed" ? SIGNING_COPY.adoptTyped : SIGNING_COPY.adopt}`;
}

/** Why a typed name cannot sign, or null. A real name can be short or in any script; this stops only what is clearly not one. */
export function signerNameProblem(value: unknown): string | null {
  const name = typeof value === "string" ? value.trim() : "";
  if (!name) return "Type your full name to sign.";
  if (name.length < 2 || name.length > 200 || !/\p{L}/u.test(name) || /[@\d]/.test(name) || /^(test|n\/?a|none|asdf|x+)$/i.test(name)) return "Type your real full name to sign.";
  return null;
}

/** An address with only its first letter and its domain showing. */
export function maskedEmail(email: string): string {
  const [name = "", domain = ""] = email.split("@");
  return `${name.slice(0, 1)}•••@${domain}`;
}

/** The box a signature is drawn in. */
export const SIGNATURE_BOX = { width: 400, height: 150 } as const;

const MAX_DRAWING_CHARS = 60_000;
const MIN_POINTS = 8;
const MIN_WIDTH = 40;
const DRAWING = /^(?:[ML]\d{1,3}(?:\.\d)? \d{1,3}(?:\.\d)?)+$/;

/** Why a drawing cannot be a signature, or null. Only `M` and `L` commands with numbers pass, so it is safe to render, and a dot or a dash is not a signature. */
export function drawingProblem(value: unknown): string | null {
  if (typeof value !== "string" || value.length > MAX_DRAWING_CHARS || !DRAWING.test(value)) return SIGNING_COPY.drawingRequired;
  const points = [...value.matchAll(/[ML](\d+(?:\.\d)?) (\d+(?:\.\d)?)/g)].map(match => [Number(match[1]), Number(match[2])] as const);
  if (points.length < MIN_POINTS) return SIGNING_COPY.drawingRequired;
  if (points.some(([x, y]) => x > SIGNATURE_BOX.width || y > SIGNATURE_BOX.height)) return SIGNING_COPY.drawingRequired;
  const xs = points.map(([x]) => x);
  return Math.max(...xs) - Math.min(...xs) < MIN_WIDTH ? SIGNING_COPY.drawingRequired : null;
}

/** Whether `value` is a time zone this runtime can show a time in. */
export function isTimeZone(value: unknown): value is string {
  if (typeof value !== "string" || !value || value.length > 64) return false;
  try { new Intl.DateTimeFormat("en-US", { timeZone: value }); return true; } catch { return false; }
}

/** The date and time a stamp prints, with the zone it was signed in. */
export function stampTime(iso: string, timeZone?: string | null): string {
  const zone = isTimeZone(timeZone) ? timeZone : "UTC";
  return new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: zone }).format(new Date(iso)) +
    " " + (new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "short" }).formatToParts(new Date(iso)).find(part => part.type === "timeZoneName")?.value ?? zone);
}

/** The date a signer sees fill itself in while they type. The stamp's time is the server's, set when they sign. */
export function stampDate(date: Date, timeZone?: string | null): string {
  return new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: isTimeZone(timeZone) ? timeZone : "UTC" }).format(date);
}

/** The stamp of a record. */
export function stampOf(record: SignatureRecord): Required<StampFacts> {
  return { name: record.printed_name, drawing: record.signature_image, company: record.legal_name, signedAt: record.accepted_at, timeZone: record.time_zone, signatureId: record.signature_id };
}
