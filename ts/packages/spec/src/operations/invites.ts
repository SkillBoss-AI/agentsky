// Workspace invitations, as the join page takes them up.
import { z } from "zod";
import { noInput, operation, operationGroup, type AnyOperation } from "./define";
import { jsonResponse } from "./wording";

const id = (what: string) => z.string().trim().min(1).max(200).describe(what);

const previewOperation = operation({
  id: "invite.preview",
  host: "asteroids",
  http: { method: "GET", path: "/invites/{token}" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    openapi: {
      summary: "What an invitation link offers the signed-in person [read]",
      description: "status is open (this account may join), joined, wrong_email (sent to a different address) or closed (used, withdrawn or expired).",
      params: { token: "The token from the invitation link" },
      responses: {
            "200": jsonResponse("OK", { type: "object", properties: {
              workspace: { type: "object", properties: { slug: { type: "string" }, name: { type: "string" } } },
              invited_by: { type: "string" }, role: { type: "string", enum: ["admin", "member"] }, email: { type: "string" },
              status: { type: "string", enum: ["open", "joined", "wrong_email", "closed"] },
            } })},
    },
  },
  agent: true,
  teach: "What an invitation link offers the signed-in person (GET /invites/{token}).",
  clients: ["web", "mac"],
});

const acceptOperation = operation({
  id: "invite.accept", tier: "trust",
  host: "asteroids",
  http: { method: "POST", path: "/invites/{token}", body: "ignored" },
  scope: "write",
  effect: "change",
  input: noInput,
  surfaces: {
    mcp: { name: "accept_workspace_invite", title: "Join a workspace", input: { token: id("Invitation token") }, noBody: true, noWorkspace: true },
    sky: "universe join",
    openapi: {
      summary: "Join the workspace through an invitation link [write]",
      description: "Only an account signed in with the invited, verified email may join; a credential limited to one workspace cannot.",
      responses: { "200": jsonResponse("OK", { type: "object", properties: { workspace: { type: "object", properties: { slug: { type: "string" }, name: { type: "string" } } } } })},
    },
  },
  agent: true,
  teach: "Join a workspace through its invitation link, as the join page's button does (POST /invites/{token}); token is the part after /join/. Only an account signed in with the invited, verified email may join; a key fixed to one workspace cannot.",
  clients: ["web", "mac"],
});

export const invites = { preview: previewOperation, accept: acceptOperation };

export const INVITE_OPERATIONS: AnyOperation[] = [previewOperation, acceptOperation];

export const INVITES_GROUP = operationGroup({
  host: "asteroids",
  prefix: "/invites",
  operations: INVITE_OPERATIONS,
  exceptions: [
    { method: "GET", path: "/invites/{token}/public", reason: "Answers an invitation's public preview with no credential at all: route() resolves a caller first, and this one is the page shown before anyone is signed in." },
  ],
});
