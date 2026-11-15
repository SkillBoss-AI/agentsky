// One appearance across every app on a domain.
//
// The accent and the theme used to live in each app's own localStorage, so
// the consumer app and the console on its subdomain could disagree: a person
// who picked Viva Magenta on the apex opened Usage & billing on the platform
// host and got blue. Both choices are now also kept in cookies on the
// registrable domain, which every app under it can read before first paint.
// The cookie is the source of truth across apps; localStorage stays the
// per-app mirror next-themes and the pickers already read.

/** Cookie carrying the accent name, shared across the domain's apps. */
export const ACCENT_COOKIE = "ast-accent";
/** Cookie carrying the theme (`light`, `dark` or `system`), shared the same way. */
export const THEME_COOKIE = "ast-theme";
/** next-themes' own localStorage key. */
export const THEME_STORAGE_KEY = "theme";

const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365;

const PROBE_COOKIE = "ast-probe";

/** Whether this browser lets the current document set a cookie on `domain`.
 *  A browser refuses a `Domain` that is a public suffix (`co.uk`, `com`), so
 *  asking it is the one public-suffix-aware check that needs no list. */
function browserAcceptsDomain(domain: string): boolean {
  document.cookie = `${PROBE_COOKIE}=1; Path=/; Max-Age=60; Domain=${domain}`;
  const accepted = document.cookie.split("; ").includes(`${PROBE_COOKIE}=1`);
  if (accepted) document.cookie = `${PROBE_COOKIE}=; Path=/; Max-Age=0; Domain=${domain}`;
  return accepted;
}

/** The `Domain` a shared appearance cookie should carry for a host: its
 *  registrable domain, the shortest parent the browser accepts, so
 *  `example.com` and `platform.example.com` read the same cookie and
 *  `app.acme.co.uk` shares `acme.co.uk` rather than the rejected `co.uk`.
 *  Null where a cookie cannot or need not span subdomains: localhost, an IP
 *  address, a bare one-label host, or a host whose parents are all refused.
 *  `accepts` is the browser's verdict on a candidate domain. */
export function appearanceCookieDomain(hostname: string, accepts: (domain: string) => boolean = browserAcceptsDomain): string | null {
  const host = hostname.trim().toLowerCase();
  if (!host || host === "localhost" || host.endsWith(".localhost") || /^[\d.]+$/.test(host) || host.includes(":")) return null;
  const labels = host.split(".").filter(Boolean);
  for (let start = labels.length - 2; start >= 0; start--) {
    const candidate = labels.slice(start).join(".");
    if (accepts(candidate)) return candidate;
  }
  return null;
}

/** Writes one appearance cookie for the current document's domain. */
export function writeAppearanceCookie(name: string, value: string): void {
  if (typeof document === "undefined") return;
  const domain = appearanceCookieDomain(window.location.hostname);
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=${ONE_YEAR_SECONDS}; SameSite=Lax${domain ? `; Domain=${domain}` : ""}${secure}`;
}

/** Reads one cookie from the current document, or null. */
export function readAppearanceCookie(name: string): string | null {
  if (typeof document === "undefined") return null;
  const prefix = `${name}=`;
  const entry = document.cookie.split("; ").find((part) => part.startsWith(prefix));
  return entry ? decodeURIComponent(entry.slice(prefix.length)) : null;
}

/**
 * The inline script a layout runs in `<head>`, before first paint, so the
 * accent and theme are applied without a flash. The precedence is fixed:
 * a domain cookie wins (another app may have changed it) and is mirrored
 * into localStorage, where next-themes and the pickers read; with no cookie,
 * the app's own localStorage value is the legacy preference and seeds the
 * cookie, so a choice made before the cookies existed reaches the other
 * apps on the person's next visit instead of staying origin-local. When two
 * apps hold different legacy values, the first one opened seeds the cookie
 * and the other follows it. `data-accent` goes on `<html>` for every
 * accent; with nothing valid saved it is the default, which is applied but
 * not persisted, so a later change of default reaches everyone who never
 * chose.
 *
 * The cookie-domain probe below repeats `appearanceCookieDomain` in plain
 * ES5, because the script runs as inline text, outside any bundle.
 *
 * @param accents the accent names the stylesheet has ramps for
 * @param legacy earlier accent names and what they map to now
 * @param accentStorageKey the localStorage key the app keeps the accent in
 * @param defaultAccent the accent applied when nothing valid is saved
 */
export function appearanceBootScript({
  accents,
  legacy = {},
  accentStorageKey,
  defaultAccent,
}: {
  accents: readonly string[];
  legacy?: Readonly<Record<string, string>>;
  accentStorageKey: string;
  defaultAccent: string;
}): string {
  return (
    "(function(){try{" +
    "var c=document.cookie.split('; ');" +
    "function g(n){for(var i=0;i<c.length;i++){if(c[i].indexOf(n+'=')===0)return decodeURIComponent(c[i].slice(n.length+1));}return null;}" +
    `var ok=${JSON.stringify(accents)},legacy=${JSON.stringify(legacy)},key=${JSON.stringify(accentStorageKey)};` +
    "function d(){var h=location.hostname.toLowerCase();" +
    "if(!h||h==='localhost'||/\\.localhost$/.test(h)||/^[\\d.]+$/.test(h)||h.indexOf(':')>=0)return '';" +
    "var l=h.split('.').filter(Boolean);" +
    `for(var s=l.length-2;s>=0;s--){var x=l.slice(s).join('.');document.cookie='${PROBE_COOKIE}=1; Path=/; Max-Age=60; Domain='+x;` +
    `if(document.cookie.indexOf('${PROBE_COOKIE}=1')>=0){document.cookie='${PROBE_COOKIE}=; Path=/; Max-Age=0; Domain='+x;return x;}}return '';}` +
    "function w(n,v){var x=d();document.cookie=n+'='+encodeURIComponent(v)+'; Path=/; Max-Age=" + ONE_YEAR_SECONDS + "; SameSite=Lax'+(x?'; Domain='+x:'')+(location.protocol==='https:'?'; Secure':'');}" +
    `var ok=${JSON.stringify(accents)},legacy=${JSON.stringify(legacy)},key=${JSON.stringify(accentStorageKey)};` +
    `var ac=${JSON.stringify(ACCENT_COOKIE)},a=g(ac)||localStorage.getItem(key);a=legacy[a]||a;` +
    "if(a&&ok.indexOf(a)>=0){localStorage.setItem(key,a);" +
    "if(g(ac)!==a)w(ac,a);}" +
    `else a=${JSON.stringify(defaultAccent)};` +
    "document.documentElement.setAttribute('data-accent',a);" +
    `var tc=${JSON.stringify(THEME_COOKIE)},tk=${JSON.stringify(THEME_STORAGE_KEY)},t=g(tc);` +
    "function th(v){return v==='light'||v==='dark'||v==='system';}" +
    "if(th(t)){if(localStorage.getItem(tk)!==t)localStorage.setItem(tk,t);}" +
    "else{t=localStorage.getItem(tk);if(th(t))w(tc,t);}" +
    "}catch(e){}})();"
  );
}
