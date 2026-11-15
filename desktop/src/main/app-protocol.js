"use strict";

const path = require("node:path");
const BRAND = require("../../brand");

const HOST = BRAND.appHost;
const ORIGIN = `app://${HOST}`;

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".wasm": "application/wasm",
  ".bcmap": "application/octet-stream",
  ".pfb": "application/octet-stream",
  ".otf": "font/otf",
  ".ttf": "font/ttf",
};

const CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self'",
  "img-src 'self' data: https:",
  "font-src 'self'",
  "connect-src 'self'",
  "worker-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

/** The file under `rendererDir` (the interface package's dist/) that an app://agentsky/ URL names, with its type; null for anything else. */
function resolveAsset(requestUrl, { rendererDir }) {
  let url;
  try {
    url = new URL(requestUrl);
  } catch {
    return null;
  }
  if (url.protocol !== "app:" || url.host !== HOST) return null;
  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    return null;
  }
  if (pathname === "/") pathname = "/index.html";
  const type = TYPES[path.extname(pathname)];
  if (!type) return null;
  const file = path.join(rendererDir, pathname);
  if (!file.startsWith(`${rendererDir}${path.sep}`)) return null;
  return { file, type };
}

function isAppUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "app:" && url.host === HOST;
  } catch {
    return false;
  }
}

module.exports = { ORIGIN, CONTENT_SECURITY_POLICY, resolveAsset, isAppUrl };
