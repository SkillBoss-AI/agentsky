import { z } from "zod";

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}, "Use a valid calendar date.");

export const browserTaskSchema = z.object({
  task: z.string().trim().min(12).max(16000),
  startUrl: z.url().refine(value => {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password
      && url.hostname.includes(".") && !/^[\d.]+$/.test(url.hostname)
      && !url.hostname.endsWith(".local") && !url.hostname.endsWith(".internal");
  }, "Use a public HTTPS starting page."),
  viewport: z.object({ width: z.number().int().min(640).max(1920), height: z.number().int().min(480).max(1440) }).strict(),
  verification: z.object({
    kind: z.literal("google-flights"),
    origin: z.string().trim().min(1).max(120),
    destination: z.string().trim().min(1).max(120),
    departureDate: dateSchema,
    returnDate: dateSchema.optional(),
    passengers: z.number().int().min(1).max(9),
    cabin: z.enum(["economy", "premium-economy", "business", "first"]),
  }).strict().optional(),
}).strict().refine(value => !value.verification?.returnDate
  || value.verification.returnDate >= value.verification.departureDate,
{ message: "Return date must be on or after departure.", path: ["verification", "returnDate"] });

export type BrowserTaskConfig = z.infer<typeof browserTaskSchema>;

export type BrowserVerificationStatus = "passed" | "failed" | "unverified";

export interface BrowserVerification {
  status: BrowserVerificationStatus;
  checks: { label: string; status: BrowserVerificationStatus; detail: string }[];
}

/** Owner-visible browser state. Provider connection credentials are never exposed. */
export interface BrowserSessionView {
  id: string;
  status: "preparing" | "running" | "reconnecting" | "completed" | "blocked" | "failed" | "stopped" | "expired";
  viewerUrl: string | null;
  url: string;
  startedAt: string;
  expiresAt: string;
  endedAt?: string | null;
  elapsedMs: number;
  actionCount: number;
  progress?: string | null;
  claim?: string | null;
  resolvedModel?: string | null;
  requestedModel?: string | null;
  resolvedModels?: string[];
  helperModels?: string[];
  actions: { id: string; verb: string; detail: string; timestamp: string; durationMs?: number }[];
  verification: BrowserVerification | null;
  lastScreenshot: string | null;
  lastScreenshotAt?: string | null;
  error?: string | null;
  costs: {
    decisionUsd: number; helperUsd: number; browserUsd: number; runtimeUsd: number; totalUsd: number; chargedUsd: number;
    otherUsd?: number;
    coveredBy?: "subscription" | "arena" | null;
    pricingComplete?: boolean;
    unpricedModelCalls?: number;
    unpricedModels?: string[];
    accountingState?: "pending" | "settled";
    pendingReasons?: ("browser" | "runtime" | "agent")[];
  };
}

/** A deterministic search shared by both contestants, dated relative to launch. */
export function defaultBrowserTask(now = new Date()): BrowserTaskConfig {
  const departure = new Date(now);
  departure.setUTCDate(departure.getUTCDate() + 30);
  const departureDate = departure.toISOString().slice(0, 10);
  return {
    task: `Find one-way flights from San Francisco (SFO) to New York (JFK) on ${departureDate} for 1 adult in economy. Stop when matching flight results are visible. Do not book or purchase anything.`,
    startUrl: "https://www.google.com/travel/flights",
    viewport: { width: 1120, height: 780 },
    verification: { kind: "google-flights", origin: "SFO", destination: "JFK", departureDate, passengers: 1, cabin: "economy" },
  };
}

/** Instructions attached only to sessions using the isolated browser environment. */
export function browserTaskInstruction(config: BrowserTaskConfig): { name: string; content: string } {
  return {
    name: "browser-task.md",
    content: [
      "# Browser task",
      config.task,
      `Starting page: ${config.startUrl}`,
      `Viewport: ${config.viewport.width} × ${config.viewport.height}.`,
      "Read `/workspace/.browser-skill/SKILL.md` and use the attached session browser bridge. The browser is already isolated for this task; do not create another browser or use another browser provider.",
      "Run `/app/py/.venv/bin/python /workspace/.browser-skill/browser_cli.py observe` to inspect the page. It returns the URL, page text and indexed elements.",
      "Run `/app/py/.venv/bin/python /workspace/.browser-skill/browser_cli.py act INDEX` to click; add `--text VALUE` to enter text or `--value OPTION` to select a value. Run `/app/py/.venv/bin/python /workspace/.browser-skill/browser_cli.py scroll PIXELS` to scroll.",
      "Observe again before every action. If the bridge reports a stale observation, observe and choose again. Never repeat an action after an uncertain response without observing its result first.",
      "When finished, run `/app/py/.venv/bin/python /workspace/.browser-skill/browser_cli.py finish --status completed` (or `blocked`/`failed` when appropriate), then summarize the visible result. The platform verifies the task separately from your completion claim.",
      "Stop at search results. Do not book, purchase, sign in, or submit personal information.",
    ].join("\n\n"),
  };
}
