import { z } from "zod";

export const codeReviewTargetSchema = z.string().trim().max(2048).transform((value, ctx) => {
  try {
    const url = new URL(value);
    const match = /^\/([\w.-]+)\/([\w.-]+)\/pull\/([1-9]\d*)(?:\/.*)?$/.exec(url.pathname);
    if (url.protocol !== "https:" || url.hostname !== "github.com" || url.port || url.username || url.password || !match || !Number.isSafeInteger(Number(match[3]))) throw new Error();
    return { owner: match[1]!, repo: match[2]!, number: Number(match[3]), url: `https://github.com/${match[1]}/${match[2]}/pull/${match[3]}` };
  } catch {
    ctx.addIssue({ code: "custom", message: "Enter a GitHub pull request URL." });
    return z.NEVER;
  }
});

export type CodeReviewTarget = z.infer<typeof codeReviewTargetSchema>;

/** Session metadata key for the pull request the Session's Code Review pane
 *  shows, so web and Mac reopen it. Written by the platform on `open`. */
export const CODE_REVIEW_PR_METADATA_KEY = "code_review_pr";

/** The Session's remembered pull request URL, or null when unset or invalid. */
export function sessionCodeReviewPr(metadata: unknown): string | null {
  const value = metadata && typeof metadata === "object" && !Array.isArray(metadata)
    ? (metadata as Record<string, unknown>)[CODE_REVIEW_PR_METADATA_KEY] : undefined;
  const parsed = codeReviewTargetSchema.safeParse(value);
  return parsed.success && parsed.data.url === value ? parsed.data.url : null;
}
export type CodeReviewFile = { filename: string; status: string; additions: number; deletions: number; patch?: string };
export type CodeReviewCheck = { name: string; status: string; conclusion: string | null; html_url?: string };
export type CodeReviewComment = { body: string; user?: { login?: string }; html_url?: string; state?: string };
export type CodeReviewSection<T> = { ok: true; value: T } | { ok: false; error: string };
export type CodeReviewSnapshot = {
  source: "github_mcp";
  target: CodeReviewTarget;
  head: string;
  base: string;
  title: string;
  body: string;
  state: string;
  draft: boolean;
  additions: number;
  deletions: number;
  changedFiles: number;
  files: CodeReviewSection<CodeReviewFile[]>;
  checks: CodeReviewSection<CodeReviewCheck[]>;
  reviews: CodeReviewSection<CodeReviewComment[]>;
  comments: CodeReviewSection<CodeReviewComment[]>;
  readAt: string;
};

export const codeReviewRequestSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("read"), url: codeReviewTargetSchema }).strict(),
  z.object({ action: z.literal("open"), url: codeReviewTargetSchema }).strict(),
  z.object({ action: z.literal("review"), url: codeReviewTargetSchema, head: z.string().regex(/^[a-f0-9]{40}$/i), body: z.string().trim().max(65536), event: z.enum(["COMMENT", "APPROVE", "REQUEST_CHANGES"]) }).strict().refine(request => request.event === "APPROVE" || request.body.length > 0, {path: ["body"], message: "Add a review comment."}),
]);
