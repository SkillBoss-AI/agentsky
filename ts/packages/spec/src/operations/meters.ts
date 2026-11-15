// The meter registry: what a call to each operation and tool-op of the table may book on the ledger. Metering is not a
// field of an operation; it is read here, keyed by id or by id prefix, so an operation's plugin, permission and meter
// each have one source (`pluginOfOperation`, `tierOf`, this file).
import { pluginOfOperation } from "../preinstalled-plugins";
import { defaultPermission, tierOf, type Permission, type Tier } from "./define";

/**
 * A ledger kind a call may book (`LedgerKind` in `ast-db`), named here so the table stays free of the database. The
 * margin ledger (`docs/asteroids/architecture/margin-ledger.json`) prices each one.
 */
export type Meter =
  | "MODEL_CALL"
  | "CAPABILITY_CALL"
  | "POD_RUNTIME"
  | "CONNECTOR_CALL"
  | "MEETING_RECORDING"
  | "STORAGE"
  | "HOSTING"
  | "DEVICE_PACKAGE"
  | "EGRESS";

export const METERS: readonly Meter[] = ["MODEL_CALL", "CAPABILITY_CALL", "POD_RUNTIME", "CONNECTOR_CALL", "MEETING_RECORDING", "STORAGE", "HOSTING", "DEVICE_PACKAGE", "EGRESS"];

/** An agent's work: model tokens through the gateway and the cloud machine's seconds. A Mac's own compute books nothing. */
const TURN: readonly Meter[] = ["MODEL_CALL", "POD_RUNTIME"];
const FREE: readonly Meter[] = [];

/**
 * Operation id, or an id prefix ending in `.`, to the meters a call may book. The longest match wins. An empty list is
 * a stated "books nothing", never a default: an id no entry matches does not resolve, and the table check fails.
 */
export const OPERATION_METERS: Readonly<Record<string, readonly Meter[]>> = {
  "account.": FREE,
  "actionItems.": FREE,
  "actl.": FREE,
  "agent.": FREE,
  "account_link.": FREE,
  "api_key.": FREE,
  "arena.": FREE,
  "arena.personal.start": TURN,
  "artifact.": FREE,
  "artifact.convert": ["CAPABILITY_CALL"],
  "artifact.page_backend.update": ["STORAGE"],
  "asks.": FREE,
  "asks.answer": TURN,
  "browser_profile.": FREE,
  "catalog.": FREE,
  "channel.": FREE,
  "channel.thread.message.post": ["CAPABILITY_CALL"],
  "confirmation.": FREE,
  "consumer.": FREE,
  "consumer.openConsumerSky": TURN,
  "consumer.useConsumerMarketAgent": TURN,
  "consumer.connectConsumerConnector": ["CONNECTOR_CALL"],
  "consumer.trace.environment.open": ["POD_RUNTIME"],
  "consumer.trace.import.ingest": ["STORAGE"],
  "db.": FREE,
  "db.put": ["STORAGE"],
  "db.import": ["STORAGE"],
  "digest.": FREE,
  "email.": FREE,
  "email.send": ["CAPABILITY_CALL"],
  "environment.": FREE,
  "external_account.": FREE,
  "graph.": FREE,
  "external_account.connect": ["CONNECTOR_CALL"],
  "file.": FREE,
  "file.upload.create": ["STORAGE"],
  "file.upload.complete": ["STORAGE"],
  "file.write": ["STORAGE"],
  "file.import": ["STORAGE"],
  "file.read": ["EGRESS"],
  "file.export": ["EGRESS"],
  "file.link.download": ["EGRESS"],
  "gateway.": FREE,
  "gateway.try.run": ["MODEL_CALL", "CAPABILITY_CALL"],
  "help.": FREE,
  "hook_rule.": FREE,
  "imports.": FREE,
  "invite.": FREE,
  "library.": FREE,
  "link.": FREE,
  "link.message": TURN,
  "mac.": FREE,
  "mac.start.mac.chat": ["MODEL_CALL"],
  "media.": FREE,
  "media.create": ["CAPABILITY_CALL"],
  "media.job.deliver": ["STORAGE"],
  "meeting_auto_join.": FREE,
  "meeting_auto_join.set": ["MEETING_RECORDING"],
  "meeting_auto_join.live": ["MEETING_RECORDING"],
  "memory.": FREE,
  "memory.create": ["STORAGE"],
  "memory.save": ["STORAGE"],
  "memory_store.": FREE,
  "memory_store.import": ["STORAGE"],
  "memory_version.": FREE,
  "model_subscription.": FREE,
  "namespace_provider.": FREE,
  "notification.": FREE,
  "notification_action.": FREE,
  "notification_action.run": TURN,
  "notification_preference.": FREE,
  "trace_library.": FREE,
  "permission.": FREE,
  "plugin.": FREE,
  "plugin.call": ["CONNECTOR_CALL"],
  "plugin.device_package.read": ["DEVICE_PACKAGE"],
  "plugin.session.start": TURN,
  "projects.": FREE,
  "routine.": FREE,
  "routine_run.": FREE,
  "rule.": FREE,
  "run.": FREE,
  "run.create": TURN,
  "run.retry": TURN,
  "run.control": TURN,
  "search.": FREE,
  "search.web": ["CAPABILITY_CALL"],
  "session.": FREE,
  "session.fork": TURN,
  "session.handoff.start": TURN,
  "session.local_handoff.start": TURN,
  "session.return_to_cloud": TURN,
  "session.goal.set": TURN,
  "session.goal.resume": TURN,
  "session.mentions": TURN,
  "session.browser.prepare": ["CAPABILITY_CALL"],
  "session.browser.command": ["CAPABILITY_CALL"],
  "session.browser.tabs": ["CAPABILITY_CALL"],
  "session.live_browser.start": ["CAPABILITY_CALL"],
  "session.live_browser.control": ["CAPABILITY_CALL"],
  "session.sandbox.": ["POD_RUNTIME"],
  "session.runtime.sendMessage": TURN,
  "session.runtime.hireAgent": TURN,
  "session.runtime.askSky": TURN,
  "session.runtime.runCapability": ["CAPABILITY_CALL"],
  "session.runtime.sendEmail": ["CAPABILITY_CALL"],
  "session.runtime.postToChannel": ["CAPABILITY_CALL"],
  "session.runtime.callConnector": ["CONNECTOR_CALL"],
  "session.runtime.driveBrowser": ["CAPABILITY_CALL"],
  "session.runtime.askBrowserTakeover": ["CAPABILITY_CALL"],
  "session.runtime.handOffBrowser": ["CAPABILITY_CALL"],
  "session.runtime.saveAsset": ["STORAGE"],
  "session.runtime.writeTaskFile": ["STORAGE"],
  "session.runtime.writeMemoryStore": ["STORAGE"],
  "session.runtime.publishArtifact": ["STORAGE"],
  "sessions.": FREE,
  "sessions.sideChat": TURN,
  "signing.": FREE,
  "site.": FREE,
  "site.deploy": ["STORAGE", "HOSTING"],
  "sky.": FREE,
  "sky.ask": TURN,
  "sky.open": TURN,
  "task.": FREE,
  "task.artifacts.import": ["STORAGE"],
  "task.file_history.import": ["STORAGE"],
  "threads.": FREE,
  "threads.start": TURN,
  "threads.messages": TURN,
  "threads.fork": TURN,
  "threads.agents.add": TURN,
  "tool.": FREE,
  "tool.send_message": TURN,
  "tool.start_plugin_session": TURN,
  "tool.hand_off_session": TURN,
  "tool.continue_on_computer": TURN,
  "tool.return_to_cloud": TURN,
  "tool.run_routine": TURN,
  "tool.set_goal": TURN,
  "tool.answer_request": TURN,
  "tool.connect_workspace_app": ["CONNECTOR_CALL"],
  "tool.import_artifact": ["STORAGE"],
  "tool.copy_artifact": ["STORAGE"],
  "tool.save_artifact_file": ["STORAGE"],
  "tool.save_design_system_file": ["STORAGE"],
  "tool.save_design_tokens": ["STORAGE"],
  "tool.save_personal_skill": ["STORAGE"],
  "tool.save_shared_library_file": ["STORAGE"],
  "tool.publish_library_file": ["STORAGE"],
  "tool.write_task_file": ["STORAGE"],
  "tracking.": FREE,
  "universe.": FREE,
  "vault.": FREE,
  "webhook.": FREE,
  "whoami": FREE,
  "workspace_context.": FREE,
};

/** The meters a call to `id` may book, from the longest registry entry that matches it; null when none does. */
export function metersOf(id: string): readonly Meter[] | null {
  if (OPERATION_METERS[id]) return OPERATION_METERS[id];
  let best: string | null = null;
  for (const key of Object.keys(OPERATION_METERS)) {
    if (key.endsWith(".") && id.startsWith(key) && (!best || key.length > best.length)) best = key;
  }
  return best ? OPERATION_METERS[best]! : null;
}

/** What one row of the table resolves to: its plugin (or the kernel), its tier and default permission, and its meters. */
export type OperationResolution = {
  id: string;
  plugin: string;
  tier: Tier;
  permission: Permission;
  meters: readonly Meter[] | null;
};

/** Resolves a row from the three sources of truth; `meters` is null when the meter registry has no entry for it. */
export function resolveOperation(op: { id: string; tier?: Tier; effect: "read" | "create" | "change" | "destructive"; permission?: Permission }): OperationResolution {
  return { id: op.id, plugin: pluginOfOperation(op.id)?.id ?? "kernel", tier: tierOf(op), permission: defaultPermission(op), meters: metersOf(op.id) };
}
