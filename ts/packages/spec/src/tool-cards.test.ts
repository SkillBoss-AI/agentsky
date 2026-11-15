import { describe, expect, it } from "vitest";
import { CAPABILITY_GROUP_DEFS, CAPABILITY_IDS, CAPABILITY_META, TOOL_CARD_DEFS, TOOL_GROUP_HOSTS, capabilityGroupLabel, pluginHostOf, toolCardDef, toolCardMcpEnabled, toolCardMcpToolName } from "./index";
import { agentOffInChat, capabilityOffId, isCapabilityOff, isPluginOff, offCapabilityIds, pluginCatalogIndexInstruction, toolCapabilityIds } from "./plugins-off";
import { pluginProduct } from "./plugin-resource";
import { preinstalledOf } from "./preinstalled-plugins";

const groupIds = new Set(CAPABILITY_GROUP_DEFS.map((group) => group.id));

describe("tool cards", () => {
  it("name only real groups, each on one card, under ids no group or capability uses", () => {
    const listed = TOOL_CARD_DEFS.flatMap((card) => card.groups);
    expect(listed.filter((id) => !groupIds.has(id))).toEqual([]);
    expect(new Set(listed).size).toBe(listed.length);
    const taken = new Set<string>([...groupIds, ...CAPABILITY_IDS]);
    expect(TOOL_CARD_DEFS.filter((card) => taken.has(card.id)).map((card) => card.id)).toEqual([]);
  });

  it("leave no group a card of its own but those with no billing contract, which are never listed", () => {
    const placed = (id: string) => TOOL_CARD_DEFS.some((card) => card.groups.includes(id)) || TOOL_GROUP_HOSTS[id] || preinstalledOf(`tool:${id}`) || pluginProduct(`tool:${id}`);
    expect(CAPABILITY_GROUP_DEFS.filter((group) => group.scope !== "agent" && !placed(group.id)).map((group) => group.id)).toEqual(["embedding.openai", "embedding.voyage", "rerank.voyage", "ocr.mistral"]);
  });

  it("say what a card does without naming a vendor a listed part may not be", () => {
    const vendors = [...new Set(Object.values(CAPABILITY_META).map((meta) => meta.vendorLabel))];
    for (const card of TOOL_CARD_DEFS) expect(vendors.filter((vendor) => card.description.includes(vendor)), card.id).toEqual([]);
  });

  it("name each media and search part by its verb and its model or vendor", () => {
    const label = (id: string) => capabilityGroupLabel(CAPABILITY_GROUP_DEFS.find((group) => group.id === id)!);
    for (const card of TOOL_CARD_DEFS.filter((card) => ["web-search", "image-generation", "video-generation", "text-to-speech", "music-and-sound", "transcription", "maps"].includes(card.id))) {
      for (const id of card.groups) expect(label(id), id).toMatch(/^[A-Z][a-z]+( [a-z]+)* with /);
    }
  });

  it("put TinyFish's browser tools and every browser's logins on the one Web browser", () => {
    expect(pluginHostOf("tool:tinyfish.web")).toBe("plugin:browser-use");
    expect(pluginHostOf("tool:tinyfish.agent")).toBe("plugin:browser-use");
    expect(pluginHostOf("browser:mine")).toBe("plugin:browser-use");
    expect(pluginHostOf("tool:exa.web")).toBeUndefined();
  });
});

describe("switching a tool card", () => {
  it("switches every capability of every group on it", () => {
    expect(toolCapabilityIds("web-search")).toEqual(["exa.search", "exa.contents", "tinyfish.search", "exa.answer"]);
    expect(isCapabilityOff(["tool:web-search"], "exa.contents")).toBe(true);
    expect(capabilityOffId(["tool:web-search"], "exa.contents")).toBe("tool:web-search");
    expect(offCapabilityIds(["tool:web-search"])).toEqual(["exa.search", "exa.contents", "tinyfish.search", "exa.answer"]);
    expect(isPluginOff(["tool:web-search"], "tool:exa.web")).toBe(true);
  });

  it("keeps every stored switch of a group or capability working", () => {
    expect(isCapabilityOff(["tool:exa.web"], "exa.search")).toBe(true);
    expect(capabilityOffId(["tool:exa.web"], "exa.search")).toBe("tool:exa.web");
    expect(isCapabilityOff(["tool:dataforseo.serp"], "dataforseo.serp")).toBe(true);
    expect(isCapabilityOff(["tool:dataforseo.serp"], "dataforseo.labs")).toBe(false);
    expect(isPluginOff(["tool:exa.search", "tool:exa.contents"], "tool:exa.web")).toBe(true);
  });

  it("reads a card off only when it is listed or every part is off", () => {
    expect(isPluginOff(["tool:exa.web"], "tool:web-search")).toBe(false);
    expect(isPluginOff(["tool:exa.web", "tool:tinyfish.search", "tool:exa.answer"], "tool:web-search")).toBe(true);
  });

  it("lets a chat switch one part back on under a card its agent has off", () => {
    expect(agentOffInChat(["tool:web-search"], ["tool:exa.answer"])).toEqual(["tool:exa.search", "tool:exa.contents", "tool:tinyfish.search"]);
    expect(agentOffInChat(["tool:web-search"], ["tool:web-search"])).toEqual([]);
  });

  it("is what the catalog index offers an agent", () => {
    const { content } = pluginCatalogIndexInstruction();
    expect(content).toContain("`tool:dataforseo` DataForSEO:");
    expect(content).not.toContain("`tool:dataforseo.serp`");
    expect(content).not.toContain("`tool:tinyfish.web`");
  });
});

describe("a tool card served as MCP", () => {
  const card = toolCardDef("dataforseo")!;

  it("is DataForSEO alone for now, named for its maker", () => {
    expect(card.label).toBe("DataForSEO");
    expect(TOOL_CARD_DEFS.filter((def) => def.mcp).map((def) => def.id)).toEqual(["dataforseo"]);
  });

  it("names one tool per group, the shared vendor dropped", () => {
    const names = card.groups.map((group) => toolCardMcpToolName(card as typeof card & { mcp: { prefix: string } }, group));
    expect(names).toContain("seo_serp");
    expect(names).toContain("seo_keyword_data");
    expect(names).toContain("seo_backlinks");
    expect(names).toContain("seo_onpage");
    expect(names.every((name) => /^[a-z0-9_]{1,64}$/.test(name))).toBe(true);
    expect(new Set(names).size).toBe(names.length);
  });

  it("is served only where the switch names it", () => {
    expect(toolCardMcpEnabled(card, {})).toBe(false);
    expect(toolCardMcpEnabled(card, { TOOL_CARD_MCP: "image-generation, dataforseo" })).toBe(true);
    expect(toolCardMcpEnabled(toolCardDef("image-generation")!, { TOOL_CARD_MCP: "image-generation" })).toBe(false);
  });
});
