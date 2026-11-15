"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { callsIn, probePaths, probe, verdict } = require("../scripts/api-route-probe");

test("the probe list is the app's own API paths, with ids as placeholders and queries dropped", () => {
  const source = [
    'api.request("GET", "/consumer/market")',
    "this.api.request(\"PATCH\", `/consumer/sessions/${sessionRef(id)}/access`, body)",
    'api.request("GET", `/billing/usage${query.size ? `?${query}` : ""}`)',
    'api.request("POST", `/confirmations/${encodeURIComponent(id)}/${decision === "approve" ? "approve" : "reject"}`)',
    'api.request(method, path)',
  ].join("\n");
  assert.deepEqual(callsIn(source), [
    { method: "GET", path: "/consumer/market" },
    { method: "PATCH", path: "/consumer/sessions/probe/access" },
    { method: "GET", path: "/billing/usage" },
    { method: "POST", path: "/confirmations/probe/approve" },
  ]);
});

test("the shipped app calls the consumer routes the 2026-11-11 outage lost", () => {
  const paths = probePaths();
  for (const route of ["/consumer/market", "/consumer/plans", "/consumer/billing", "/consumer/workspaces", "/consumer/sky"]) {
    assert.ok(paths.includes(route), `${route} is not in the probe list`);
  }
});

test("a path is served unless the web app's HTML 404 page, a 5xx or nothing answers", async () => {
  assert.equal(verdict(401), null);
  assert.equal(verdict(405), null);
  assert.equal(verdict(404, "application/json"), null);
  assert.match(verdict(404, "text/html; charset=utf-8"), /no service answers/);
  assert.match(verdict(502), /failed/);
  assert.equal(verdict(0), "unreachable");

  const answers = { "/consumer/market": [404, "text/html"], "/threads": [401, "application/json"] };
  const fetchImpl = async (url) => {
    const [status, type] = answers[new URL(url).pathname.slice("/v1".length)];
    return new Response(null, { status, headers: { "content-type": type } });
  };
  const results = await probe({ base: "https://api.example.test/v1", paths: Object.keys(answers), fetchImpl });
  assert.deepEqual(results.map(({ path, problem }) => [path, Boolean(problem)]), [["/consumer/market", true], ["/threads", false]]);
});
