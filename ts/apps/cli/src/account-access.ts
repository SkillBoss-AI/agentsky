// What a person holds on their own account outside a workspace: the share
// links others handed them (`sky link`), credit invite links (`sky billing
// claim`), the apps they let into their account (`sky auth apps`), and their
// marketing email choice. The commands build requests and print answers; who
// may do what is the platform's rule.
import { api, ApiError } from "./api.js";

/** The token of a share link, from the token itself or a /s/<token> URL. */
export function linkToken(ref: string): string {
  const fromUrl = /\/s\/([A-Za-z0-9_-]+)\/?(?:[?#].*)?$/.exec(ref.trim());
  const token = fromUrl ? fromUrl[1] : ref.trim();
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) throw new ApiError(400, "invalid_request", "a share link is a /s/<token> URL or its token");
  return token;
}

/** Send a message through a guest share link; the turn runs as the session's owner. */
export async function sendViaLink(ref: string, text: string, idempotencyKey: string): Promise<void> {
  await api("POST", `/links/${encodeURIComponent(linkToken(ref))}/messages`, { text }, { idempotencyKey });
}

/** Stop the running turn on the session a guest share link opens. */
export async function stopViaLink(ref: string): Promise<void> {
  await api("POST", `/links/${encodeURIComponent(linkToken(ref))}/interrupt`);
}

/** The code of a credit invite, from the code itself or an /i/<code> URL. */
export function inviteCode(ref: string): string {
  const fromUrl = /\/i\/([^/?#]+)\/?(?:[?#].*)?$/.exec(ref.trim());
  const code = fromUrl ? decodeURIComponent(fromUrl[1]) : ref.trim();
  if (!code) throw new ApiError(400, "invalid_request", "a credit invite is an /i/<code> URL or its code");
  return code;
}

export type CreditInviteClaim = { status: "granted" | "already_claimed"; amount_usd: number };

/** Claim a credit invite link for the caller's own balance. */
export async function claimCreditInvite(ref: string): Promise<CreditInviteClaim> {
  return api<CreditInviteClaim>("POST", "/billing/credit-invites/claim", { code: inviteCode(ref) });
}

export function renderCreditInviteClaim(claim: CreditInviteClaim): string {
  const amount = `$${claim.amount_usd.toFixed(2)}`;
  return claim.status === "granted" ? `Added ${amount} of credit to your balance` : `Already claimed: this link added ${amount} to your balance`;
}

export type OauthGrant = { client_id: string; name: string; scopes: string[]; review_status: "unreviewed" | "approved"; allowed_at: string | null };

/** The registered apps the caller let into their account. */
export async function listAppGrants(): Promise<OauthGrant[]> {
  return (await api<{ oauth_grants: OauthGrant[] }>("GET", "/oauth_grants")).oauth_grants;
}

/** Remove an app's access to the caller's own account. */
export async function revokeAppGrant(clientId: string): Promise<void> {
  await api("DELETE", `/oauth_grants/${encodeURIComponent(clientId)}`);
}

export function renderAppGrant(grant: OauthGrant): string {
  const since = grant.allowed_at ? `  since ${grant.allowed_at.slice(0, 10)}` : "";
  const review = grant.review_status === "approved" ? "" : "  (unreviewed)";
  return `${grant.client_id}  ${grant.name || "(unnamed)"}  ${grant.scopes.join(" ")}${since}${review}`;
}

/** Unsubscribe the caller's own address from AgentSky marketing email. */
export async function unsubscribeMarketing(): Promise<{ marketing: boolean }> {
  const { notification_preferences } = await api<{ notification_preferences: { email: { marketing: boolean } } }>(
    "PATCH",
    "/notification-preferences",
    { email: { marketing: false } },
  );
  return { marketing: notification_preferences.email.marketing };
}
