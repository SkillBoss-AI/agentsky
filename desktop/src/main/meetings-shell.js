"use strict";

const BRAND = require("../../brand");

// The open app's side of Meetings. Call notes, their speakers, the follow-up and the note upload are the closed
// Meetings device plugin (../device-plugins/meetings, capability meetings.notes@1), which the official build
// bundles. A build without it, or with it switched off, still runs: Meetings reads as not installed, its window
// calls fail (no handler is registered), agents' call-note tools refuse, and nothing records.

const NOT_INSTALLED = `Meetings is not installed in this ${BRAND.productName}. Install it from Settings › Plugins.`;

/**
 * Meetings from the device plugin's capability, or the stand-in a build without it drives. `capability` is
 * `devicePlugins.capability("meetings", "meetings.notes@1")`; `options` are what `register` takes.
 */
function meetingsFrom(capability, options) {
  if (capability) return capability.register(options);
  return unavailableMeetings();
}

/** The object the app drives when the Meetings plugin is absent: every call answers that it is not installed. */
function unavailableMeetings() {
  const refuse = () => { throw new Error(NOT_INSTALLED); };
  const state = () => ({ enabled: false, running: false, recording: false, installed: false, problem: NOT_INSTALLED, calls: [] });
  const tools = new Proxy({}, { get: () => refuse });
  return {
    notes: null,
    speakers: () => null,
    context: () => null,
    state,
    configure: () => state(),
    trayLook: () => ({ title: "", tooltip: BRAND.productName, status: null, canRecord: false, recordingByHand: false }),
    startRecording: refuse,
    stopRecording: refuse,
    systemAudio: () => "not-determined",
    start() {},
    localeChanged() {},
    beforeQuit() {},
    setEnabled() {},
    setWorkspaceAllowed() {},
    pluginStatus: (status) => ({ ...status, running: false, recording: false, installed: false, problem: NOT_INSTALLED }),
    artifactSaved: async () => false,
    todoSaved: async () => false,
    followUpRunning() {},
    async followUpIdle() {},
    recoverFollowUps() {},
    followUpLifted() {},
    followUpCloudInput: () => null,
    host: tools,
    handoff: tools,
    device: { speakers: () => [], enrollSpeaker: refuse, forgetSpeaker: refuse, skipCall: refuse },
  };
}

module.exports = { NOT_INSTALLED, meetingsFrom, unavailableMeetings };
