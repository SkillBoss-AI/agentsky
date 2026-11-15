import { describe, expect, it } from "vitest";
import { AGENT_TYPES } from "./index";
import { filtersMcpTools, HARNESS_MCP_CLIENT, platformMcpTier, takesMcpServers } from "./harness-capabilities";

describe("platformMcpTier", () => {
  it("gives every harness a tier: native where it has an MCP client, bridged otherwise", () => {
    for (const harness of AGENT_TYPES) {
      expect(platformMcpTier(harness), harness).toBe(HARNESS_MCP_CLIENT[harness] === "none" ? "bridged" : "native");
    }
  });
});

describe("the MCP client of a harness", () => {
  it("takes servers exactly when it is native, and filters tools only when it says so", () => {
    for (const harness of AGENT_TYPES) {
      expect(takesMcpServers(harness), harness).toBe(platformMcpTier(harness) === "native");
      expect(filtersMcpTools(harness), harness).toBe(HARNESS_MCP_CLIENT[harness] === "servers_filtered");
    }
    expect(filtersMcpTools("claude_code")).toBe(true);
    expect(takesMcpServers("dsh") && !filtersMcpTools("dsh")).toBe(true);
    expect(takesMcpServers("goose")).toBe(false);
  });
});
