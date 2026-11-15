// sky browser-profile — your saved-login browser and what others shared with
// you, via the public API (/v1/browser_profiles…). Your browser is yours in
// every workspace; share it with a member or the whole workspace. A workspace
// key sees only what is shared with the whole workspace. Requires an ast_ API
// key and the BROWSER_PROFILES flag on the workspace.
import { api, ApiError } from "./api.js";

type Person = { id: string; email: string | null; name: string | null };

export type BrowserProfileSite = {
  site_id?: string;
  site: string;
  status: "ready" | "needs_signin" | "removing";
  signed_in_by: Person | null;
  signed_in_at: string;
  last_used_at: string | null;
};

export type BrowserProfileShare = {
  id: string;
  grantee: { type: "workspace" } | { type: "member"; user: Person };
  sites: string[] | null;
  created_at: string;
};

export type BrowserProfile = {
  scope: "mine" | "shared" | "workspace";
  revision: number;
  owner?: Person;
  sites: BrowserProfileSite[];
  shares?: BrowserProfileShare[];
};

export async function listBrowserProfiles(): Promise<BrowserProfile[]> {
  const { data } = await api<{ data: BrowserProfile[] }>("GET", "/browser_profiles");
  return data;
}

export type ImportResult = { sites: string[]; delivery?: { session_id: string; profile_id: string; revision: number; ready: boolean; pod_id?: string } };

export async function importBrowserProfileState(scope: string, state: unknown): Promise<ImportResult> {
  return api<ImportResult>("POST", `/browser_profiles/${encodeURIComponent(scope)}/imports`, state);
}

/** The sites of your browser, or for a workspace key what is shared with the workspace. */
export async function listBrowserProfileSites(): Promise<BrowserProfileSite[]> {
  const profiles = await listBrowserProfiles();
  return (profiles.find(entry => entry.scope === "mine") ?? profiles.find(entry => entry.scope === "workspace"))?.sites ?? [];
}

export async function removeBrowserProfileSite(site: string): Promise<void> {
  const sites = await listBrowserProfileSites();
  const row = sites.find(entry => entry.site === site) ?? sites.find(entry => entry.site_id === site);
  if (!row) throw new ApiError(404, "not_found", "site not found in your browser");
  await api("DELETE", `/browser_profiles/mine/sites/${row.site_id ? `${encodeURIComponent(row.site_id)}?by=id` : encodeURIComponent(row.site)}`);
}

/** Share your browser with one member (their user id) or, with no member, everyone in the workspace; no sites means every site. */
export async function shareBrowserProfile(member: string | undefined, sites: string[]): Promise<BrowserProfileShare> {
  const { share } = await api<{ share: BrowserProfileShare }>("POST", "/browser_profiles/mine/shares", {
    grantee: member ? { user_id: member } : "workspace",
    sites: sites.length ? sites : null,
  });
  return share;
}

export async function unshareBrowserProfile(shareId: string): Promise<void> {
  await api("DELETE", `/browser_profiles/mine/shares/${encodeURIComponent(shareId)}`);
}

export function renderBrowserProfileSite(site: BrowserProfileSite): string {
  const who = site.signed_in_by?.email ?? site.signed_in_by?.name ?? "unknown";
  const used = site.last_used_at ? `used ${site.last_used_at.slice(0, 10)}` : "never used";
  return `${site.site.padEnd(40)} ${site.status.padEnd(14)} ${who}  ${used}${site.status === "removing" && site.site_id ? `  retry with site ID ${site.site_id}` : ""}`;
}

export function renderBrowserProfileShare(share: BrowserProfileShare): string {
  const who = share.grantee.type === "workspace" ? "everyone in this workspace" : share.grantee.user.email ?? share.grantee.user.name ?? share.grantee.user.id;
  return `shared with ${who}: ${share.sites ? share.sites.join(", ") : "every site"}  (share ${share.id})`;
}

export function renderBrowserProfile(profile: BrowserProfile): string {
  const title = profile.scope === "mine" ? "your browser"
    : profile.scope === "shared" ? `shared with you by ${profile.owner?.email ?? profile.owner?.name ?? profile.owner?.id ?? "someone"}`
      : "shared with this workspace";
  const lines: string[] = [`${title}  revision: ${profile.revision}  sites: ${profile.sites.length}`];
  for (const site of profile.sites) lines.push(`  ${renderBrowserProfileSite(site)}`);
  for (const share of profile.shares ?? []) lines.push(`  ${renderBrowserProfileShare(share)}`);
  return lines.join("\n");
}
