// Pinned harness CLI versions — MIRROR of the version pins in
// py/agent/<type>/Dockerfile.prod. Guarded by
// py/tests/test_harness_version_contract.py; bump both together.

import type { AgentType } from "./index";

/** The platform's current pinned harness CLI version per agent type. New
 *  specs are stamped with these; a spec's own harnessVersion wins at
 *  provision time. */
export const HARNESS_VERSIONS: Record<AgentType, string> = {
  agoragentic_acp: "1.3.0",
  amp_acp: "0.10.0",
  auggie: "0.36.0",
  autohand: "0.2.1",
  cline: "3.0.74",
  codebuddy_code: "2.164.0",
  cortex_code: "1.1.104",
  corust_agent: "0.6.0",
  crow_cli: "0.1.46",
  cursor: "2026.10.01",
  deepagents: "0.1.34",
  devin: "3000.11.3",
  dimcode: "0.5.16",
  dirac: "0.5.18",
  factory_droid: "0.237.0",
  fast_agent: "0.10.53",
  gemini: "0.63.0",
  github_copilot_cli: "1.0.95",
  glm_acp_agent: "1.14.0",
  antigravity_acp: "1.3.0",
  goose: "1.58.0",
  grok_build: "1.0.77",
  harn: "0.10.159",
  junie: "3579.5.0",
  kilo: "7.8.27",
  kimchi: "1.9.1",
  minimax_code: "0.7.6",
  minion_code: "0.1.45",
  mistral_vibe: "2.26.1",
  nova: "1.1.38",
  poolside: "1.0.16",
  qoder: "1.1.67",
  qwen_code: "0.25.0",
  sigit: "1.7.10",
  stakpak: "0.3.88",
  vtcode: "0.175.1",
  code_assistant: "0.2.16",
  docker_cagent: "1.158.0",
  kiro: "2.28.0",
  muse_code: "1.4.4",
  openhands: "1.16.0",

  claude_code: "2.1.319",
  codex: "0.166.0",
  hermes: "0.22.2",
  openclaw: "2026.10.7",
  pi: "1.4.0",
  dsh: "0.1.5rc1",
  kimi_code: "2.2.0",
  opencode: "1.19.5",
  jev: "1231850a0bf1a0c0341fe408ef1668dbbfdfac46-r3",

  // Workspace-defined harness: the real version lives on the Harness row;
  // "workspace" is a sentinel that prevents the map from triggering a
  // missing-key error while keeping the contract test green.
  workspace_acp: "workspace",
};
