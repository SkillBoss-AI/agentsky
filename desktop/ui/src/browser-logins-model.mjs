import { BROWSER_LOGINS_COPY as WEB_COPY } from "./web-browser-logins.mjs";
import { LANGUAGE, t } from "./i18n.mjs";

const translated = (value) => (typeof value === "string" ? t(value) : Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, translated(entry)])));

/** Every word the Browser tab and Settings › Browser logins show, the web's, in the interface's language; `{name}` placeholders are kept. */
export const BROWSER_LOGINS_COPY = translated(WEB_COPY);
const COPY = BROWSER_LOGINS_COPY;

/** The choice that opens a browser: mine, or `user:<id>` for one someone shared with me. */
export function choiceOf(profile) {
  return profile.scope === "mine" || !profile.owner ? "mine" : `user:${profile.owner.id}`;
}

/** What the Browser tab calls a browser: "Mine", "Ann shared with you", or "Signed out" for none. */
export function choiceLabel(profile) {
  if (!profile) return COPY.choices.fresh.label;
  if (profile.scope === "mine" || !profile.owner) return COPY.choices.mine.label;
  return COPY.choices.shared.label.replace("{name}", profile.owner.name);
}

export function choiceHint(profile) {
  if (!profile) return COPY.choices.fresh.hint;
  if (profile.scope === "mine" || !profile.owner) return COPY.choices.mine.hint;
  return COPY.choices.shared.hint.replace("{name}", profile.owner.name);
}

/** One line saying where the chat runs and which logins its agent opens with, in the web's words (`browserWhereLine`). */
export function browserWhereLine(session, opensWith) {
  const host = session.host ?? { kind: "cloud" };
  if (host.kind === "cloud" && session.delegated && !session.blocked) return COPY.where.cloud.replace("{logins}", () => COPY.delegated.label.replace("{name}", () => session.delegated.name ?? COPY.delegated.owner));
  if (host.kind === "cloud") return COPY.where.cloud.replace("{logins}", () => choiceLabel(session.blocked ? null : opensWith));
  const logins = session.choice === "mine" && !session.blocked ? COPY.where.macLogins : choiceLabel(null);
  const where = host.owner ? COPY.where.mac.replace("{owner}", () => host.owner) : COPY.where.aMac;
  return where.replace("{logins}", () => logins);
}

/** What the agent does with an owner's logins shared with this chat, as on the web (`delegatedHint`). */
export function delegatedHint(delegated) {
  return COPY.delegated.hint.replace("{name}", () => delegated.name ?? COPY.delegated.owner);
}

/** The one sentence explaining a signed-out start the person did not pick, or null, as on the web (`blockedNotice`). */
export function blockedNotice(blocked) {
  if (!blocked) return null;
  if (blocked === "shared") return COPY.blocked.shared;
  if (blocked === "not_shared") return COPY.notShared;
  return COPY.blocked.other;
}

/** The browsers a chat can open with, mine first, as the web's picker lists them. */
export function browserChoices(profiles) {
  const mine = profiles.find((profile) => profile.scope === "mine") ?? { scope: "mine", sites: [] };
  return [mine, ...profiles.filter((profile) => profile.scope === "shared")];
}

/** "Shared with Everyone in Acme, Ann", or that nobody has it. */
export function sharedWithText(shares, workspace) {
  if (!shares.length) return COPY.share.nobody;
  const who = shares.map((share) => share.grantee ? share.grantee.name : COPY.share.everyone.replace("{workspace}", workspace));
  return COPY.share.sharedWith.replace("{who}", who.join(", "));
}

const UNITS = [["day", 86_400_000], ["hour", 3_600_000], ["minute", 60_000]];

export function ago(at, now = Date.now()) {
  const elapsed = now - Date.parse(at);
  for (const [unit, ms] of UNITS) {
    if (elapsed >= ms) return new Intl.RelativeTimeFormat(LANGUAGE, { numeric: "auto" }).format(-Math.floor(elapsed / ms), unit);
  }
  return t("just now");
}

/** "Alice signed in 2 hours ago · used 1 hour ago", or what to do when the login was lost. */
export function siteDetail(site, now = Date.now()) {
  if (site.status === "removing") return COPY.site.removing;
  if (site.status === "needs_signin") return COPY.site.needsSignIn;
  const signedIn = site.signedInAt
    ? (site.signedInBy ? t("{name} signed in {when}", { name: site.signedInBy, when: ago(site.signedInAt, now) }) : t("Signed in {when}", { when: ago(site.signedInAt, now) }))
    : (site.signedInBy ? t("{name} signed in", { name: site.signedInBy }) : t("Signed in"));
  return site.lastUsedAt ? `${signedIn} · ${t("used {when}", { when: ago(site.lastUsedAt, now) })}` : signedIn;
}
