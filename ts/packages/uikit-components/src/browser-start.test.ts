import { describe, expect, it } from "vitest";
import { BROWSER_START_LIMIT, browserControl, browserStartRows, isTestSite, siteAddress, siteName } from "./browser-start";

describe("an empty browser's list", () => {
  it("lists signed-in sites, then this session's, then recent, each once, in one row style", () => {
    const rows = browserStartRows({
      signedIn: ["github.com", "notion.so"],
      session: [{ url: "https://linear.app/acme" }, { url: "https://github.com/acme/web" }],
      recent: [{ url: "https://www.figma.com/file/1" }, { url: "https://linear.app/" }],
    });
    expect(rows.map((row) => [row.title, row.mark, row.icon])).toEqual([
      ["github.com", "Signed in", "lucide-key-round"],
      ["notion.so", "Signed in", "lucide-key-round"],
      ["linear.app", "This session", "lucide-globe"],
      ["figma.com", null, "lucide-history"],
    ]);
    expect(rows[0].url).toBe("https://github.com/");
  });

  it("stops at six rows", () => {
    const recent = Array.from({ length: 10 }, (_, index) => ({ url: `https://site${index}.com/` }));
    expect(browserStartRows({ recent })).toHaveLength(BROWSER_START_LIMIT);
    expect(BROWSER_START_LIMIT).toBe(6);
  });

  it("never offers a test domain, however it was opened before", () => {
    const rows = browserStartRows({
      session: [{ url: "https://httpbin.org/get" }, { url: "https://example.com" }, { url: "http://localhost:5173/" }, { url: "http://127.0.0.1:8080" }, { url: "https://api.example.org" }, { url: "https://app.test" }],
      recent: [{ url: "https://httpbin.org/" }],
    });
    expect(rows).toEqual([]);
    expect(["httpbin.org", "example.com", "localhost:3000", "github.com"].map(isTestSite)).toEqual([true, true, true, false]);
  });

  it("offers a test domain only while the person is typing it", () => {
    expect(browserStartRows({ recent: [{ url: "http://localhost:5173/" }] })).toEqual([]);
    expect(browserStartRows({ recent: [{ url: "http://localhost:5173/" }], query: "localhost" }).map((row) => row.title)).toEqual(["localhost:5173"]);
    expect(browserStartRows({ session: [{ url: "https://httpbin.org/get" }], query: "httpbin" }).map((row) => row.title)).toEqual(["httpbin.org"]);
  });

  it("narrows to what is typed, and is empty with no history", () => {
    expect(browserStartRows({ signedIn: ["github.com", "notion.so"], query: "not" }).map((row) => row.title)).toEqual(["notion.so"]);
    expect(browserStartRows({})).toEqual([]);
  });

  it("reads what a person types as an address", () => {
    expect(siteAddress("github.com")?.href).toBe("https://github.com/");
    expect(siteAddress("localhost:5173")?.href).toBe("http://localhost:5173/");
    expect(siteAddress("what is the weather")).toBeNull();
    expect(siteAddress("ftp://files.acme.com")).toBeNull();
    expect(siteName("https://www.figma.com/file/1")).toBe("figma.com");
  });
});

describe("who holds the agent's browser", () => {
  it("offers Take over while the agent drives, Hand back while the person holds it, and neither once access ended", () => {
    expect(browserControl("agent", "linear.app")).toMatchObject({ line: "Agent is using {site}", values: { site: "linear.app" }, takeOver: { held: false, label: "Take over", action: "take-over" }, end: { action: "stop" } });
    expect(browserControl("agent", null).line).toBe("An agent is using this browser");
    expect(browserControl("person", "linear.app")).toMatchObject({ line: "You have control. The agent is waiting.", values: {}, takeOver: { held: true, label: "Hand back", action: "hand-back" }, end: { action: "stop" } });
    expect(browserControl("ended", "linear.app")).toMatchObject({ takeOver: null, end: { label: "Close", action: "close-all" } });
  });
});
