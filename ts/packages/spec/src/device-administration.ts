import { posix } from "node:path";
import { z } from "zod";

const absolutePath = z.string().min(1).max(4096).refine((value) => value.startsWith("/") && !value.includes("\0") && posix.normalize(value) === value, "A normalized absolute path is required.");
const origin = z.string().min(1).max(4096).refine((value) => {
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password && url.origin === value;
  } catch {
    return false;
  }
}, "An exact HTTP or HTTPS origin without credentials is required.");
export const browserOriginSchema = origin.max(2048).refine((value) => !value.includes("*"), "Browser origins cannot contain wildcards.");
const png = z.string().max(1024 * 1024).refine((value) => {
  const prefix = "data:image/png;base64,";
  if (!value.startsWith(prefix)) return false;
  const encoded = value.slice(prefix.length);
  return !!encoded && /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded) && Buffer.from(encoded, "base64").toString("base64") === encoded;
}, "A canonical PNG base64 data URL is required.");
const empty = z.object({}).strict();
const workspaceFile = {
  fileId: z.string().regex(/^file_[A-Za-z0-9_-]{1,160}$/).optional(),
  sizeBytes: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/).optional(),
};
const chartSource = z.object({ dataUrl: png.optional(), ...workspaceFile, filePath: absolutePath, replaceExisting: z.boolean().optional() }).strict().refine((value) => (
  value.fileId === undefined
    ? value.dataUrl !== undefined && value.sizeBytes === undefined && value.sha256 === undefined
    : value.dataUrl === undefined && value.sizeBytes !== undefined && value.sha256 !== undefined
), "Provide inline PNG data or a workspace file with its exact size and SHA-256.");
const chartDestination = { filePath: absolutePath.optional(), replaceExisting: z.boolean().optional() };
const chartCapture = z.union([
  z.object({ rect: z.object({ x: z.number().int().min(0), y: z.number().int().min(0), width: z.number().int().min(1), height: z.number().int().min(1) }).strict(), ...chartDestination }).strict(),
  z.object({ target: z.object({ kind: z.literal("thread-result"), threadId: z.string().regex(/^[a-zA-Z0-9_-]{1,200}$/) }).strict(), ...chartDestination }).strict(),
]).refine(value => value.replaceExisting === undefined || value.filePath !== undefined, "replaceExisting requires filePath.");
const syncArguments = z.object({
  workspace: z.string().max(300).optional(), enabled: z.boolean().optional(),
  terminal: z.boolean().optional(), cloudFolders: z.boolean().optional(), config: z.boolean().optional(),
  terminalWorkspace: z.string().max(300).nullable().optional(),
  excludedFolders: z.array(z.string().max(4096).regex(/^\//)).max(2000).optional(),
  excludedChats: z.array(z.string().max(4096)).max(2000).optional(),
  backfillDays: z.number().int().min(0).max(3650).optional(),
}).strict().refine((args) => Object.keys(args).length > 0, "Provide at least one supported setting.").refine((args) => (args.workspace === undefined) === (args.enabled === undefined), "workspace and enabled must be given together.");

export const administrationArgumentSchemas = {
  legacy_drafts_list: z.object({ offset: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(), limit: z.number().int().min(1).max(100).optional(), version: z.string().regex(/^[a-f0-9]{64}$/).optional() }).strict(),
  legacy_drafts_adopt: z.object({ id: z.string().regex(/^[a-f0-9]{64}$/) }).strict(),
  device_configure_app_access: z.object({ app: z.enum(["mail", "notes", "calendar", "reminders", "contacts"]), blocked: z.boolean() }).strict(),
  device_configure_blocked_folder: z.object({ path: absolutePath, blocked: z.boolean() }).strict(),
  device_configure_screen_reach: z.object({ allowed: z.boolean() }).strict(),
  device_forget_screen_app: z.object({ bundleId: z.string().min(1).max(300) }).strict(),
  device_forget_chrome_site: z.object({ origin }).strict(),
  device_configure_setup_files: z.object({ allow: z.boolean() }).strict(),
  device_setup_state: empty, device_prepare_local_agents: empty,
  device_auth_state: empty, device_cancel_sign_in: empty, device_sign_out: empty, device_available_plans: empty,
  device_cancel_plan_sign_in: z.object({ provider: z.enum(["anthropic", "openai"]) }).strict(),
  device_capture_arena_chart: chartCapture,
  device_save_arena_chart: chartSource,
  device_configure_local_sync: syncArguments,
  device_relaunch: empty, device_restart_to_update: empty,
} as const;

export const administrationOperations = [
  "legacy_drafts_list", "legacy_drafts_adopt",
  "device_configure_app_access", "device_configure_blocked_folder", "device_configure_screen_reach",
  "device_forget_screen_app", "device_forget_chrome_site", "device_configure_setup_files",
  "device_setup_state", "device_prepare_local_agents",
  "device_auth_state", "device_cancel_sign_in", "device_sign_out", "device_available_plans",
  "device_cancel_plan_sign_in", "device_capture_arena_chart", "device_save_arena_chart",
  "device_configure_local_sync", "device_relaunch", "device_restart_to_update",
] as const satisfies readonly (keyof typeof administrationArgumentSchemas)[];

export const administrationOperationSchema = z.enum(administrationOperations);
export const administrationRequestIdSchema = z.string().regex(/^[A-Za-z0-9_-]{16,200}$/);

/** Validates the closed native administration operation and its exact request envelope. */
export function parseAdministrationCall(operation: string, input: unknown): { arguments: Record<string, unknown>; request_id: string } {
  const name = administrationOperationSchema.parse(operation);
  return z.object({ arguments: administrationArgumentSchemas[name], request_id: administrationRequestIdSchema }).strict().parse(input);
}

/** Returns only explicit sync destinations for the caller's workspace authorization checks. */
export function requestedAdministrationWorkspaces(operation: string, args: Record<string, unknown>): Array<string | null> {
  if (operation !== "device_configure_local_sync") return [];
  const parsed = syncArguments.parse(args);
  const destinations: Array<string | null> = [];
  if (parsed.workspace !== undefined) destinations.push(parsed.workspace || null);
  if (parsed.terminalWorkspace !== undefined) destinations.push(parsed.terminalWorkspace || null);
  return [...new Set(destinations)];
}
