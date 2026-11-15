export interface ChannelBillingNoticeInput {
  code: string;
  origin: string;
  workspaceSlug?: string | null;
  sessionId?: string;
  started?: boolean;
  fundingUnavailable?: boolean;
  /** The language of the person the line reaches. Default English. */
  language?: "en" | "zh";
}

const WORDS = {
  en: {
    budget: "This task reached its budget.",
    member: "The member running this reached their workspace spending limit.",
    out: "Out of credit.",
    attention: "Billing needs attention.",
    raiseBudget: (url: string) => `Raise or remove the budget: ${url}.`,
    askOwner: "Ask the task's owner to raise or remove its budget.",
    askAdmin: (workspace?: string | null) => `Ask an admin${workspace ? ` of workspace ${workspace}` : " of this task's workspace"} to raise that member's limit.`,
    askWorkspace: (workspace: string) => `Ask an owner or admin of workspace ${workspace} to open Settings → Members → Workspace billing.`,
    askPayer: "Ask the person who pays for this task, or a workspace admin, to fix it.",
    addCredit: (url: string) => `Add credit: ${url}.`,
    started: "Then send 'continue'.",
    resend: "Then send your request again.",
  },
  zh: {
    budget: "这个任务已达到预算。",
    member: "运行它的成员已达到工作区消费上限。",
    out: "余额已用完。",
    attention: "账单需要处理。",
    raiseBudget: (url: string) => `调高或取消预算：${url} 。`,
    askOwner: "请任务所有者调高或取消预算。",
    askAdmin: (workspace?: string | null) => `请${workspace ? `工作区 ${workspace} ` : "这个任务所在工作区"}的管理员调高该成员的上限。`,
    askWorkspace: (workspace: string) => `请工作区 ${workspace} 的所有者或管理员打开 设置 → 成员 → 工作区账单。`,
    askPayer: "请为这个任务付费的人或工作区管理员处理。",
    addCredit: (url: string) => `充值：${url} 。`,
    started: "然后发送“continue”。",
    resend: "然后重新发送你的请求。",
  },
};

/** Project a platform billing refusal into the original conversation, without changing payment or retry authority. */
export function channelBillingNotice(input: ChannelBillingNoticeInput): string | null {
  const wallet = new Set(["NO_CREDITS", "insufficient_credits", "payment_setup_required", "workspace_wallet_empty", "workspace_wallet_unavailable", "workspace_payer_required", "workspace_payer_unavailable"]);
  const member = input.code === "member_limit_reached";
  const budget = input.code === "budget_reached";
  if (!wallet.has(input.code) && !member && !budget) return null;
  const origin = new URL(input.origin).origin;
  const workspace = input.workspaceSlug;
  const billing = `${origin}/settings?tab=billing${workspace ? `&workspace=${encodeURIComponent(workspace)}` : ""}`;
  const words = WORDS[input.language ?? "en"];
  const empty = ["NO_CREDITS", "insufficient_credits", "workspace_wallet_empty", "payment_setup_required"].includes(input.code);
  const reason = budget ? words.budget : member ? words.member : empty ? words.out : words.attention;
  const action = budget
    ? input.sessionId ? words.raiseBudget(`${origin}/playground/session/${encodeURIComponent(input.sessionId)}`) : words.askOwner
    : member
      ? words.askAdmin(workspace)
      : input.fundingUnavailable
        ? workspace ? words.askWorkspace(workspace) : words.askPayer
        : words.addCredit(billing);
  return `${reason} ${action} ${input.started ? words.started : words.resend}`;
}
