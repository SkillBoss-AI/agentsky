/** Native discovery stub; the live platform remains the owner of the guide. */
export const ORCHESTRATION_DISCOVERY_SKILL = `---
name: orchestration
description: Coordinate other available agents, supervise delegated work, answer helper questions, verify delivered artifacts, and record acceptance or rework. Use for requested delegation or independent work that benefits from another agent.
---
# Agent coordination

Load the current command and receipt contract before coordinating work:

1. Run \`actl update\` to use the platform's published CLI.
2. Run \`actl hire guide\` and read its returned guide.

Use the native subagent tools when they fit the requested agent identity and
execution environment. Platform helpers have separate sessions and sandboxes;
the returned guide explains their shared task files and durable receipts.
The user remains the authority for the objective, permissions, and human decisions.
`;
