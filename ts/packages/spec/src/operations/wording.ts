// Text and small response builders several operation definitions share.

/** What an agent is told about a secret it passes through a tool call. */
export const SECRET_RETENTION = (secret: string) => `AgentSky masks the ${secret} in this call's task story, session transcript and work graph event, but your own client and its model provider keep it as sent, and a session running on AgentSky keeps it in that session's raw trace and model call capture.`;

/** One documented answer, as the hand-written reference spells it. */
export function jsonResponse(description: string, schema: object): object {
  return { description, content: { "application/json": { schema } } };
}
