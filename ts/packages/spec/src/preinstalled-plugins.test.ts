import { describe, expect, it } from "vitest";
import { isExportOperation, offRequirement, pluginOfOperation, preinstalledOffMessage } from "./preinstalled-plugins";
import { preinstalledOfCapability } from "./plugins-off";
import { permissionEntry } from "./operations";

describe("the plugin that owns an operation", () => {
  it("is read from owns prefixes, the session runtime's included", () => {
    expect(pluginOfOperation("file.list")?.id).toBe("plugin:files");
    expect(pluginOfOperation("session.runtime.publishArtifact")?.id).toBe("plugin:artifacts");
    expect(pluginOfOperation("session.runtime.sendEmail")?.id).toBe("plugin:email");
    expect(pluginOfOperation("session.runtime.writeMemoryStore")?.id).toBe("plugin:memory");
    expect(pluginOfOperation("session.runtime.grepContext")?.id).toBe("plugin:search");
    expect(pluginOfOperation("session.runtime.driveBrowser")?.id).toBe("plugin:browser-use");
    expect(pluginOfOperation("meeting_auto_join.set")?.id).toBe("mac:meetings");
    expect(pluginOfOperation("digest.list")?.id).toBe("mac:computer-history");
    expect(pluginOfOperation("session.runtime.notifyPerson")).toBeNull();
  });

  it("is read from a plugin's tools for an MCP tool's row", () => {
    expect(pluginOfOperation("tool.read_timeline_day")?.id).toBe("mac:computer-history");
    expect(pluginOfOperation("tool.decide_reflection_proposal")?.id).toBe("plugin:task-collection");
    expect(pluginOfOperation("tool.list_workspaces")).toBeNull();
  });

  it("leaves a person able to stop and read out what a plugin made", () => {
    for (const id of ["tool.pause_timeline", "tool.resume_timeline", "tool.read_timeline_pause", "meeting_auto_join.cancel_recorder", "session.runtime.readTaskFile", "session.runtime.finishBrowserTakeover", "file.export"]) {
      expect(isExportOperation(id), id).toBe(true);
    }
    for (const id of ["tool.read_timeline_day", "meeting_auto_join.live", "session.runtime.writeTaskFile", "session.runtime.driveBrowser"]) {
      expect(isExportOperation(id), id).toBe(false);
    }
  });

  it("names only operations that are on the table", () => {
    for (const id of ["session.runtime.publishArtifact", "session.runtime.sendEmail", "session.runtime.grepContext", "session.runtime.readPersonalContext", "session.runtime.writeTaskFile", "session.runtime.saveAsset", "tool.pause_timeline"]) {
      expect(permissionEntry(id), id).toBeTruthy();
    }
  });
});

describe("a workspace's switched-off requirement", () => {
  it("finds the plugin itself first, then what it requires", () => {
    expect(offRequirement("plugin:artifacts", {})).toBeNull();
    expect(offRequirement("plugin:artifacts", { "plugin:files": "disabled" })).toEqual({ id: "plugin:files", state: "disabled" });
    expect(offRequirement("plugin:artifacts", { "plugin:artifacts": "uninstalled", "plugin:files": "disabled" })).toEqual({ id: "plugin:artifacts", state: "uninstalled" });
    expect(offRequirement("plugin:artifacts", { "plugin:artifacts": "enabled" })).toBeNull();
  });

  it("says what is off, what still exports it and how to restore it", () => {
    const message = preinstalledOffMessage("plugin:artifacts", { id: "plugin:files", state: "disabled" });
    expect(message).toContain("Artifacts needs Files & storage, which is switched off in this workspace.");
    expect(message).toContain("artifact.bundle.export");
    expect(message).toContain("POST /plugins/plugin:files/add");
  });
});

describe("the pre-installed plugin governing a capability", () => {
  it("is the plugin it is a member of, or the host of its group", () => {
    expect(preinstalledOfCapability("recall.meeting-record")).toBe("mac:meetings");
    expect(preinstalledOfCapability("tinyfish.browser")).toBe("plugin:browser-use");
    expect(preinstalledOfCapability("tinyfish.agent")).toBe("plugin:browser-use");
    expect(preinstalledOfCapability("exa.search")).toBeNull();
  });
});
