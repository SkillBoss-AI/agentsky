/**
 * Who a credential request card is for, as plain data and words: the web's React card and the Mac's Preact card read
 * these answers and only draw them. A credential is usable only in the turns of the person who saved it, so the
 * platform addresses each `request_secret` form to the person whose turn asked (`forUserId`, `forName`, stamped when
 * the agent posted it). Only that person sees the form; anyone else sees at most a line saying whom it waits for.
 * No framework, no imports: this file is copied to the Mac by desktop/ui/scripts/sync-web-credential-audience.js.
 */

/** `addressee`: the viewer is the person asked, and gets the form. `other`: someone else is, so no form. `anyone`: a
 *  form from before the platform addressed them, drawn as it always was. */
export type CredentialAudience = "addressee" | "other" | "anyone";

/** Whom a request is for, from the viewer's side. A viewer the host could not identify is never the addressee. */
export function credentialAudience(request: { forUserId?: string | null }, viewerUserId: string | null | undefined): CredentialAudience {
  if (typeof request.forUserId !== "string" || !request.forUserId) return "anyone";
  return viewerUserId && viewerUserId === request.forUserId ? "addressee" : "other";
}

/** The line someone other than the addressee sees while the request is open. `{name}` is the addressee. */
export const CREDENTIAL_WAITING = "Waiting for {name} to add a credential.";
/** The line someone other than the addressee sees once the addressee answered. */
export const CREDENTIAL_ADDED = "{name} added a credential.";
/** Who `{name}` is when the form carries no name. */
export const CREDENTIAL_SOMEONE = "the person who asked";

/** The line for someone other than the addressee, with the addressee's name filled in. A host that translates passes
 *  the translated template and fallback name. */
export function credentialAudienceLine(request: { forName?: string | null }, answered: boolean, words: { waiting?: string; added?: string; someone?: string } = {}): string {
  const name = typeof request.forName === "string" && request.forName.trim() ? request.forName.trim() : words.someone ?? CREDENTIAL_SOMEONE;
  return (answered ? words.added ?? CREDENTIAL_ADDED : words.waiting ?? CREDENTIAL_WAITING).split("{name}").join(name);
}

/** A request card's title: what is asked, in words. The variable's name (`LINEAR_API_KEY`) is for the details, never
 *  the title. `{host}` is where the value is sent. */
export const CREDENTIAL_TITLE = "Add a secret for {host}";

/** The title with the host filled in. A host that translates passes the translated template. */
export function credentialTitle(request: { host: string }, template: string = CREDENTIAL_TITLE): string {
  return template.split("{host}").join(request.host);
}

/** The names of the viewer's own environment-variable secrets in a vault list: a turn of theirs uses only these, so
 *  only these make a name "already saved" for them. A list without `saved_by` (an older server) is read whole. */
export function ownSecretNames(secrets: ReadonlyArray<{ auth_type?: string; secret_name?: string; saved_by?: string | null }>, viewerUserId: string | null | undefined): string[] {
  return secrets.flatMap((secret) => secret.auth_type === "environment_variable" && secret.secret_name
    && (secret.saved_by === undefined || (!!viewerUserId && secret.saved_by === viewerUserId)) ? [secret.secret_name] : []);
}
