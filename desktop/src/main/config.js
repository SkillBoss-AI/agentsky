"use strict";

const BRAND = require("../../brand");

/**
 * Where this build talks to: the API, the console, the web app and the model gateway.
 *
 * The defaults are the brand's (`brand/brand.json` `endpoints`), so a fork sets its own at build time in that one file.
 * At run time `AGENTSKY_API_BASE`, `AGENTSKY_CONSOLE_BASE`, `AGENTSKY_APP_BASE` and `AGENTSKY_GATEWAY_BASE` may point
 * elsewhere, but only to a validated place: a loopback host over http or https (local development), or an https host
 * the brand lists in `endpoints.overrideHosts` (a fork's staging, say), itself or a subdomain of it. Anything else (a
 * plain-http remote host, credentials in the URL, a query or fragment, a host the brand does not list) is ignored and
 * the default is used, so an environment variable alone cannot send the person's token to a host nobody chose.
 */

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** A base URL with no trailing slash, or null when `value` is not a usable http(s) URL without credentials, query or fragment. */
function cleanBase(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username || url.password || url.search || url.hash) return null;
  return { url, base: `${url.origin}${url.pathname}`.replace(/\/$/, "") };
}

const isLoopback = (url) => LOOPBACK.has(url.hostname);

/** True when `hostname` is one of `hosts` or a subdomain of one. */
function listedHost(hostname, hosts) {
  const name = hostname.toLowerCase();
  return hosts.some((host) => name === host || name.endsWith(`.${host}`));
}

/** The brand's endpoint table, checked once: every default is https (or loopback), and every override host is a bare lower-case host name. */
function brandEndpoints(brand = BRAND) {
  const table = brand.endpoints ?? {};
  const defaults = {};
  for (const name of ["api", "console", "app", "gateway"]) {
    const clean = cleanBase(table[name]);
    if (!clean || (clean.url.protocol !== "https:" && !isLoopback(clean.url))) throw new Error(`brand.json endpoints.${name} must be an https URL without credentials, query or fragment`);
    defaults[name] = clean.base;
  }
  const overrideHosts = table.overrideHosts ?? [];
  if (!Array.isArray(overrideHosts) || !overrideHosts.every((host) => typeof host === "string" && /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host))) {
    throw new Error("brand.json endpoints.overrideHosts must list lower-case host names such as \"staging.example.com\"");
  }
  return { defaults, overrideHosts };
}

/** `value` as an override when it is a validated place (see the file comment), else null. */
function overrideBase(value, overrideHosts) {
  const clean = cleanBase(value);
  if (!clean) return null;
  if (isLoopback(clean.url)) return clean.base;
  return clean.url.protocol === "https:" && listedHost(clean.url.hostname, overrideHosts) ? clean.base : null;
}

function endpoints(env = process.env, brand = BRAND) {
  const { defaults, overrideHosts } = brandEndpoints(brand);
  return {
    apiBase: overrideBase(env.AGENTSKY_API_BASE, overrideHosts) ?? defaults.api,
    consoleBase: overrideBase(env.AGENTSKY_CONSOLE_BASE, overrideHosts) ?? defaults.console,
    appBase: overrideBase(env.AGENTSKY_APP_BASE, overrideHosts) ?? defaults.app,
  };
}

/** Model gateway override follows the other endpoints. */
function gatewayEndpoint(env = process.env, brand = BRAND) {
  const { defaults, overrideHosts } = brandEndpoints(brand);
  return overrideBase(env.AGENTSKY_GATEWAY_BASE, overrideHosts) ?? defaults.gateway;
}

module.exports = { endpoints, gatewayEndpoint, brandEndpoints };
