// A person asking for their account to be deleted, served by agent-use with an account-wide admin key.
import { z } from "zod";
import { operation, operationGroup, type AnyOperation } from "../define";

const id = (what: string) => z.string().trim().min(1).max(200).describe(what);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Args = Record<string, any>;

const request = operation({
  id: "account.deletion.request", tier: "trust", permission: "deny",
  host: "agent-use",
  http: { method: "POST", path: "/account/deletion" },
  scope: "admin",
  effect: "destructive",
  input: z.object({ confirm: z.literal("DELETE") }).strict(),
  surfaces: { mcp: { name: "request_account_deletion", title: "Request deletion of your account", input: { confirm: z.literal("DELETE") }, scope: "admin", noWorkspace: true, request: (a: Args) => ({ method: "POST", path: "/account/deletion", body: { confirm: a.confirm } }) }, openapi: {"operationId":"requestAccountDeletion","summary":"Request deletion of your own account [admin]","description":"Uses the same support queue as Settings. Requires an unrestricted personal admin key not fixed to a workspace; workspace keys, delegated credentials and support views are refused. Pass confirm DELETE. The idempotent receipt means the request is recorded, not completed deletion. Support completes deletion within 30 days; it cannot be undone. Does not clear browser sessions or revoke the calling key at request time.","tags":["Account"],"security":[{"bearerAuth":[]}],"body":{"type":"object","additionalProperties":false,"required":["confirm"],"properties":{"confirm":{"type":"string","const":"DELETE"}}},"responses":{"200":{"description":"OK","content":{"application/json":{"schema":{"type":"object","required":["requestedAt","email","emailed"],"properties":{"requestedAt":{"type":"string","format":"date-time"},"email":{"type":["string","null"]},"emailed":{"type":"boolean"}}}}}},"400":{"description":"Error — { error: { code, message } }"},"401":{"description":"Error — { error: { code, message } }"},"403":{"description":"Error — { error: { code, message } }"},"409":{"description":"Error — { error: { code, message } }"},"503":{"description":"Error — { error: { code, message } }"}}} },
  agent: true,
  teach: "Queue deletion of your own account through the same support queue as Settings (POST /account/deletion). Requires a personal admin key not fixed to one workspace. Deletion is irreversible when completed; pass confirm DELETE only on explicit user instruction. A successful receipt records the request, not completed deletion.",
  clients: ["web","mac"],
});

export const accountDeletion = { request };

export const ACCOUNT_DELETION_OPERATIONS: AnyOperation[] = [request];

export const ACCOUNT_DELETION_GROUP = operationGroup({
  host: "agent-use",
  prefix: "/account/deletion",
  operations: ACCOUNT_DELETION_OPERATIONS,
  exceptions: [

  ],
});
