"use strict";

/**
 * The `/v1` client a LocalSync test hands over: `/threads/local` goes to `local` (the fake that answers whether sync
 * is on and opens a mirrored thread), every other path to `platform`. A test swaps `client.local.request` to hold or
 * observe the thread opening.
 */
function localThreadsApi(platform = {}, local = { request: async () => ({}) }) {
  const client = {
    ...platform,
    local,
    request: (method, route, body, options) => (route === "/threads/local"
      ? client.local.request(method, route, body, options)
      : (platform.request ?? (async () => ({})))(method, route, body, options)),
  };
  return client;
}

module.exports = { localThreadsApi };
