import { describe, expect, it } from "vitest";
import { bundleGrant, grantMismatch, manifestTierProblems, pluginDefaultPermission, pluginTier } from "./plugin-tier";
import { PREINSTALLED_PLUGINS, preinstalledManifest, type PreinstalledDeclaration } from "./preinstalled-plugins";
import { PORTABLE_PLUGINS } from "./portable-plugins";
import { defaultPermission, permissionEntries, permissionEntriesOfRoute, permissionEntryOfTool, TIER_PERMISSION } from "./operations/index";

const view = (extra: Partial<PreinstalledDeclaration>): PreinstalledDeclaration => ({ id: "view:test", kind: "view", tier: "read", ships: "preinstalled", contract: 1, name: "Test", description: "", views: ["files"], shows: ["files"], ...extra });

describe("a plugin's tier", () => {
  it("holds every pre-installed manifest: nothing any of them declares needs more than its tier", () => {
    expect(PREINSTALLED_PLUGINS.flatMap(manifestTierProblems)).toEqual([]);
  });

  it("is one answer per plugin: the manifest's, or write for a plugin with no manifest", () => {
    expect(pluginTier("view:story")).toBe("read");
    expect(pluginTier("plugin:files")).toBe("write");
    expect(pluginTier("plugin:search")).toBe("read");
    expect(pluginTier("mac:computer-use")).toBe("device");
    expect(pluginDefaultPermission(pluginTier("mac:computer-use"))).toBe("ask");
    expect(pluginTier("bundle:anything")).toBe("write");
  });

  it("a portable plugin is its catalog entry, and no tool it exports starts looser than the table has it", () => {
    const severity = { allow: 0, ask: 1, deny: 2 } as const;
    expect(PORTABLE_PLUGINS.map((plugin) => plugin.id)).toEqual(["plugin:files", "plugin:artifacts", "plugin:browser-use"]);
    for (const plugin of PORTABLE_PLUGINS) {
      const manifest = preinstalledManifest(plugin.id)!;
      expect(plugin).toMatchObject({ name: manifest.name, description: manifest.description, tier: manifest.tier, ships: manifest.ships, requires: manifest.requires ?? [] });
      for (const tool of plugin.tools) {
        const entry = permissionEntryOfTool(tool.name);
        expect(entry, `${plugin.id}: ${tool.name} is a tool of the table`).not.toBeNull();
        expect(severity[tool.permission], `${plugin.id}: ${tool.name}`).toBeGreaterThanOrEqual(severity[entry!.default]);
        // The tools a target gets are the plugin's tools: none needs more than the catalog's tier.
        expect(manifestTierProblems({ ...manifest, tools: [tool.name] }), `${plugin.id}: ${tool.name}`).toEqual([]);
      }
    }
  });

  it("fails a manifest whose tools, operations or places go beyond its tier", () => {
    expect(manifestTierProblems(view({ tools: ["buy_credit"] }))).toEqual(["view:test: tool buy_credit needs tier trust, beyond its read"]);
    expect(manifestTierProblems(view({ operations: ["mac.administration.device_configure_screen_reach"], tier: "write" }))).toEqual([
      "view:test: operation mac.administration.device_configure_screen_reach needs tier device, beyond its write",
    ]);
    expect(manifestTierProblems({ ...view({}), id: "mac:x", kind: "device", tier: "write", devicePlugin: "x" })).toEqual([
      "mac:x: a device plugin needs tier device, beyond its write",
      "mac:x: a device plugin (x) needs tier device, beyond its write",
    ]);
    expect(manifestTierProblems({ ...view({}), id: "chat:x", kind: "channel" })).toEqual(["chat:x: a channel plugin needs tier write, beyond its read"]);
    // A capability plugin owns operations by prefix: each one it owns is held to its tier too.
    expect(manifestTierProblems({ ...view({}), id: "plugin:x", kind: "capability", tier: "write", owns: ["api_key.reveal"] })).toEqual(["plugin:x: operation api_key.reveal, which it owns, needs tier trust, beyond its write"]);
    expect(manifestTierProblems({ ...view({}), id: "plugin:x", kind: "capability", tier: "read", owns: ["file."] }).length).toBeGreaterThan(0);
    expect(manifestTierProblems(view({ tools: ["no_such_tool"] }))).toEqual(["view:test: tool no_such_tool is not on the table"]);
    expect(manifestTierProblems(view({ tier: "root" as never }))[0]).toContain("is not one of read, write, device, trust");
  });

  it("derives a bundle's grant from its parts and refuses a stated tier lower than they need", () => {
    expect(bundleGrant({ skills: 2 }).grant).toEqual({ tier: "read", capabilities: ["skills"] });
    expect(bundleGrant({ skills: 1, mcpServers: ["crm", "acme"] }).grant).toEqual({ tier: "write", capabilities: ["skills", "mcp:acme", "mcp:crm"] });
    expect(bundleGrant({ mcpServers: ["crm"] }, "read").problem).toBe("this plugin's parts need tier write, beyond the read it declares");
    expect(bundleGrant({ skills: 1 }, "trust").grant.tier).toBe("trust");
  });

  it("refuses an install whose declared tier or capabilities differ from what the person approved", () => {
    const declared = { tier: "device" as const, capabilities: ["mcp:crm", "skills"] };
    expect(grantMismatch(declared, undefined)).toContain("install it with approved");
    expect(grantMismatch(declared, { tier: "device", capabilities: ["skills", "mcp:crm"] })).toBeNull();
    expect(grantMismatch(declared, { tier: "write", capabilities: ["skills", "mcp:crm"] })).toBe("the plugin declares tier device, the person approved write");
    expect(grantMismatch(declared, { tier: "device", capabilities: ["skills"] })).toBe("the plugin declares mcp:crm,skills, the person approved skills");
    expect(grantMismatch({ tier: "write", capabilities: ["skills"] }, undefined)).toBeNull();
  });
});

describe("the default permission of the table's rows", () => {
  it("follows the tier: read and write run, device and trust ask", () => {
    expect(TIER_PERMISSION).toEqual({ read: "allow", write: "allow", device: "ask", trust: "ask" });
    expect(defaultPermission({ effect: "read" })).toBe("allow");
    expect(defaultPermission({ effect: "change", tier: "device" })).toBe("ask");
    expect(defaultPermission({ effect: "change", tier: "trust", permission: "deny" })).toBe("deny");
  });

  it("asks before every one of the 49 calls an agent could make that a person should decide, and denies the three that end an account or a workspace", () => {
    const tools = ["request_account_deletion", "create_api_key", "reveal_api_key", "set_auto_topup", "start_card_setup", "claim_credit_invite", "buy_credit", "accept_workspace_invite", "dispute_agent_fee", "connect_workspace_app", "invite_workspace_members", "remove_workspace_member", "set_workspace_member_role", "add_vault_secret", "delete_workspace", "connect_external_account", "connect_model_subscription", "remove_model_subscription", "copy_model_subscription", "begin_model_subscription_login", "submit_model_subscription_login_code", "switch_model_subscription_agents_to_credits", "configure_mac_app_access", "configure_mac_blocked_folder", "configure_mac_local_sync", "configure_mac_screen_reach", "configure_mac_setup_files", "prepare_mac_local_agents", "relaunch_mac", "restart_mac_to_update", "sign_out_mac", "update_mac_automation", "pair_mac_controller", "update_mac_teammate", "set_agent_secret", "set_session_access", "save_session_secret", "add_plugin_marketplace", "remove_plugin_marketplace", "set_plugin_policy"];
    const routes = ["POST /api_keys/k/restore", "POST /api_keys/k/revoke", "DELETE /universes/acme", "POST /universes/acme/keys", "DELETE /universes/acme/keys/k", "PUT /model-subscriptions/openai", "DELETE /plugins/marketplaces", "POST /plugins/marketplaces", "POST /plugins/acme/complete"];
    const decided = [
      ...tools.map((tool) => [tool, permissionEntryOfTool(tool)?.default]),
      ...routes.map((route) => { const [method, path] = route.split(" "); return [route, permissionEntriesOfRoute(method, path)[0]?.default]; }),
    ];
    expect(decided).toHaveLength(49);
    expect(decided.filter(([, permission]) => permission !== "ask" && permission !== "deny")).toEqual([]);
    expect(decided.filter(([, permission]) => permission === "deny").map(([what]) => what).sort()).toEqual(["DELETE /universes/acme", "delete_workspace", "request_account_deletion"]);
  });

  it("locks a person's own approval of a confirmation against every agent", () => {
    const locked = permissionEntries().filter((entry) => entry.locked).map((entry) => [entry.target, entry.default]);
    expect(locked).toEqual([["confirmation.approve", "deny"], ["confirmation.reject", "deny"]]);
  });
});
