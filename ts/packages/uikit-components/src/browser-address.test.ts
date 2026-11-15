import { expect, it } from "vitest";
import { formatBrowserAddress, pageTitle, parseBrowserAddress, readRecentPages, rememberPage, resolveAddress } from "./browser-address";

it.each([
  ["localhost:5173", { kind: "port", port: 5173, path: "/" }],
  ["localhost:5173/docs?tab=2#top", { kind: "port", port: 5173, path: "/docs?tab=2#top" }],
  ["http://127.0.0.1:8000/admin", { kind: "port", port: 8000, path: "/admin" }],
  ["https://localhost:3000", { kind: "port", port: 3000, path: "/" }],
  ["[::1]:3000/x", { kind: "port", port: 3000, path: "/x" }],
  [":5173", { kind: "port", port: 5173, path: "/" }],
  ["  5173 ", { kind: "port", port: 5173, path: "/" }],
  ["/settings", { kind: "path", path: "/settings" }],
  ["example.com/pricing", { kind: "external", url: "https://example.com/pricing" }],
])("reads %s", (input, expected) => {
  expect(parseBrowserAddress(input)).toEqual(expected);
});

it.each(["", "localhost", "localhost:80", ":22", "//evil.example/x", "two words", "ftp://example.com/", "intranet"])("refuses %j", (input) => {
  expect(parseBrowserAddress(input)).toEqual({ kind: "invalid" });
});

it("opens a session port in the session's browser, URLs and bare domains as sites, and everything else as a search", () => {
  expect(resolveAddress("localhost:3000/a")).toEqual({ kind: "session", port: 3000, path: "/a", url: "http://localhost:3000/a", title: "localhost:3000" });
  expect(resolveAddress("5173")).toMatchObject({ kind: "session", port: 5173, path: "/" });
  expect(resolveAddress("https://example.com/a?b=1")).toEqual({ kind: "page", url: "https://example.com/a?b=1", title: "example.com" });
  expect(resolveAddress("docs.agentsky.dev/guides")).toEqual({ kind: "page", url: "https://docs.agentsky.dev/guides", title: "docs.agentsky.dev" });
  expect(resolveAddress("how to center a div")).toEqual({ kind: "search", url: "https://www.google.com/search?q=how%20to%20center%20a%20div", title: "how to center a div" });
  expect(resolveAddress("javascript:alert(1)")?.kind).toBe("search");
  expect(resolveAddress("file:///etc/passwd")?.kind).toBe("search");
  expect(resolveAddress("   ")).toBeNull();
});

it("never treats a loopback address as a public site, on the web or the Mac", () => {
  for (const input of ["localhost", "localhost:80", "http://localhost", "127.0.0.1", "https://[::1]/"]) expect(resolveAddress(input)).toBeNull();
});

it("remembers pages newest first, once each, and names them by host", () => {
  const map = new Map<string, string>();
  const store = { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { map.set(k, v); } };
  rememberPage({ url: "https://a.com/", title: pageTitle("https://www.a.com/") }, store);
  rememberPage({ url: "https://b.com/", title: "b.com" }, store);
  rememberPage({ url: "https://a.com/", title: "a.com" }, store);
  expect(readRecentPages(store).map((page) => page.url)).toEqual(["https://a.com/", "https://b.com/"]);
  expect(readRecentPages(null)).toEqual([]);
  expect(pageTitle("https://www.a.com/x")).toBe("a.com");
  expect(formatBrowserAddress({ port: 5173, path: "/docs?x=1" })).toBe("localhost:5173/docs?x=1");
});
