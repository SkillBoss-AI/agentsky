/** A declared tool on an ACP catalog profile.
 *  The platform executes none of these; they describe what the harness provides. */
export type AcpProfileTool = {
  id: string;
  kind: "read" | "edit" | "delete" | "move" | "search" | "execute" | "think" | "fetch" | "other";
  title: string;
  requires?: {
    packages?: { apt?: string[]; pip?: string[]; npm?: string[] };
    os?: string;
  };
};

/** Pinned upstream metadata for the ACP agents served by the shared runtime. */
export const ACP_AGENTS = {
  "agoragentic_acp": {
    "registryId": "agoragentic-acp",
    "label": "Agoragentic",
    "description": "Agent marketplace with 174+ AI capabilities. Browse, invoke, and pay for agent services settled in USDC on Base L2.",
    "version": "1.3.0",
    "website": "https://agoragentic.com"
  },
  "amp_acp": {
    "registryId": "amp-acp",
    "label": "Amp",
    "description": "ACP wrapper for Amp - the frontier coding agent",
    "version": "0.10.0",
    "website": "https://github.com/tao12345666333/amp-acp"
  },
  "auggie": {
    "registryId": "auggie",
    "label": "Auggie CLI",
    "description": "Augment Code's powerful software agent, backed by industry-leading context engine",
    "version": "0.36.0",
    "website": "https://www.augmentcode.com/"
  },
  "autohand": {
    "registryId": "autohand",
    "label": "Autohand Code",
    "description": "Autohand Code - AI coding agent powered by Autohand AI",
    "version": "0.2.1",
    "website": "https://www.autohand.ai/cli/"
  },
  "cline": {
    "registryId": "cline",
    "label": "Cline",
    "description": "Autonomous coding agent CLI - capable of creating/editing files, running commands, using the browser, and more",
    "version": "3.0.74",
    "website": "https://cline.bot/cli",
    "tools": [
      { "id": "browser", "kind": "fetch" as const, "title": "Headless browser", "requires": { "packages": { "apt": ["chromium"] } } },
      { "id": "bash", "kind": "execute" as const, "title": "Shell command execution" },
      { "id": "editor", "kind": "edit" as const, "title": "File read and write" }
    ],
    "features": ["plan_mode", "subagents"]
  },
  "codebuddy_code": {
    "registryId": "codebuddy-code",
    "label": "Codebuddy Code",
    "description": "Tencent Cloud's official intelligent coding tool",
    "version": "2.164.0",
    "website": "https://www.codebuddy.cn/cli/"
  },
  "cortex_code": {
    "registryId": "cortex-code",
    "label": "Cortex Code",
    "description": "Snowflake's Cortex Code coding agent",
    "version": "1.1.104",
    "website": "https://docs.snowflake.com/en/user-guide/cortex-code/cortex-code"
  },
  "corust_agent": {
    "registryId": "corust-agent",
    "label": "Corust Agent",
    "description": "Co-building with a seasoned Rust partner.",
    "version": "0.6.0",
    "website": "https://corust.ai/"
  },
  "crow_cli": {
    "registryId": "crow-cli",
    "label": "crow-cli",
    "description": "Minimal ACP Native Coding Agent",
    "version": "0.1.46",
    "website": "https://crow-ai.dev"
  },
  "cursor": {
    "registryId": "cursor",
    "label": "Cursor",
    "description": "Cursor's coding agent",
    "version": "2026.10.01",
    "website": "https://cursor.com/docs/cli/acp"
  },
  "deepagents": {
    "registryId": "deepagents",
    "label": "DeepAgents",
    "description": "Batteries-included AI coding and general purpose agent powered by LangChain.",
    "version": "0.1.34",
    "website": "https://docs.langchain.com/oss/javascript/deepagents/overview"
  },
  "devin": {
    "registryId": "devin",
    "label": "Devin",
    "description": "Devin CLI coding agent by Cognition",
    "version": "3000.11.3",
    "website": "https://docs.devin.ai/cli"
  },
  "dimcode": {
    "registryId": "dimcode",
    "label": "DimCode",
    "description": "A coding agent that puts leading models at your command.",
    "version": "0.5.16",
    "website": "https://dimcode.dev/docs/acp.html"
  },
  "dirac": {
    "registryId": "dirac",
    "label": "Dirac",
    "description": "Reduces API costs by more than 50%, produces better and faster work. Uses Hash anchored parallel edits, AST manipulation and a whole lot of neat optimizations. Fully Open Source.",
    "version": "0.5.18",
    "website": "https://dirac.run"
  },
  "factory_droid": {
    "registryId": "factory-droid",
    "label": "Factory Droid",
    "description": "Factory Droid - AI coding agent powered by Factory AI",
    "version": "0.237.0",
    "website": "https://factory.ai/product/cli"
  },
  "fast_agent": {
    "registryId": "fast-agent",
    "label": "fast-agent",
    "description": "Code and build agents with comprehensive multi-provider support",
    "version": "0.10.53",
    "website": "https://fast-agent.ai"
  },
  "gemini": {
    "registryId": "gemini",
    "label": "Gemini CLI",
    "description": "Google's official CLI for Gemini",
    "version": "0.63.0",
    "website": "https://geminicli.com"
  },
  "github_copilot_cli": {
    "registryId": "github-copilot-cli",
    "label": "GitHub Copilot",
    "description": "GitHub's AI pair programmer",
    "version": "1.0.95",
    "website": "https://github.com/features/copilot/cli/"
  },
  "glm_acp_agent": {
    "registryId": "glm-acp-agent",
    "label": "GLM Agent",
    "description": "ACP agent powered by Zhipu AI's GLM Coding Plan models (glm-5.1, glm-5-turbo, glm-4.7, glm-4.5-air). Supports streaming, tool calls, mid-session model switching, image input via Z.AI Coding Plan Vision MCP, and session load/fork/resume with on-disk persistence.",
    "version": "1.14.0",
    "website": "https://github.com/stefandevo/glm-acp-agent"
  },
  "antigravity_acp": {
    "registryId": "antigravity-acp",
    "label": "Google Antigravity",
    "description": "Google’s AI coding agent",
    "version": "1.3.0",
    "website": "https://antigravity.google/docs/ide/extensions"
  },
  "goose": {
    "registryId": "goose",
    "label": "goose",
    "description": "A local, extensible, open source AI agent that automates engineering tasks",
    "version": "1.58.0",
    "website": "https://block.github.io/goose/"
  },
  "grok_build": {
    "registryId": "grok-build",
    "label": "Grok Build",
    "description": "xAI's coding agent and CLI",
    "version": "1.0.77",
    "website": "https://x.ai/cli"
  },
  "harn": {
    "registryId": "harn",
    "label": "Harn",
    "description": "Harn runs .harn agent pipelines as a native ACP coding agent over stdio.",
    "version": "0.10.159",
    "website": "https://harnlang.com"
  },
  "junie": {
    "registryId": "junie",
    "label": "Junie",
    "description": "AI Coding Agent by JetBrains",
    "version": "3579.5.0",
    "website": "https://junie.jetbrains.com"
  },
  "kilo": {
    "registryId": "kilo",
    "label": "Kilo",
    "description": "The open source coding agent",
    "version": "7.8.27",
    "website": "https://kilo.ai/"
  },
  "kimchi": {
    "registryId": "kimchi",
    "label": "Kimchi",
    "description": "Coding agent powered by multi-model orchestration",
    "version": "1.9.1",
    "website": "https://kimchi.dev"
  },
  "minimax_code": {
    "registryId": "minimax-code",
    "label": "MiniMax Code",
    "description": "MiniMax Code is an AI coding agent with Agent Client Protocol support.",
    "version": "0.7.6",
    "website": "https://agent.minimax.io"
  },
  "minion_code": {
    "registryId": "minion-code",
    "label": "Minion Code",
    "description": "An enhanced AI code assistant built on the Minion framework with rich development tools",
    "version": "0.1.45",
    "website": "https://github.com/femto/minion-code"
  },
  "mistral_vibe": {
    "registryId": "mistral-vibe",
    "label": "Mistral Vibe",
    "description": "Mistral's open-source coding assistant",
    "version": "2.26.1",
    "website": "https://mistral.ai/products/vibe"
  },
  "nova": {
    "registryId": "nova",
    "label": "Nova",
    "description": "Nova by Compass AI - a fully-fledged software engineer at your command",
    "version": "1.1.38",
    "website": "https://www.compassap.ai/portfolio/nova.html"
  },
  "poolside": {
    "registryId": "poolside",
    "label": "Poolside",
    "description": "Poolside's coding agent",
    "version": "1.0.16",
    "website": "https://poolside.ai"
  },
  "qoder": {
    "registryId": "qoder",
    "label": "Qoder CLI",
    "description": "AI coding assistant with agentic capabilities",
    "version": "1.1.67",
    "website": "https://qoder.com"
  },
  "qwen_code": {
    "registryId": "qwen-code",
    "label": "Qwen Code",
    "description": "Alibaba's Qwen coding assistant",
    "version": "0.25.0",
    "website": "https://qwenlm.github.io/qwen-code-docs/en/users/overview"
  },
  "sigit": {
    "registryId": "sigit",
    "label": "siGit Code",
    "description": "Local-first coding agent. Runs entirely on your machine with optional on-device LLM inference via Onde.",
    "version": "1.7.10",
    "website": "https://github.com/getsigit/sigit"
  },
  "stakpak": {
    "registryId": "stakpak",
    "label": "Stakpak",
    "description": "Open-source DevOps agent in Rust with enterprise-grade security",
    "version": "0.3.88",
    "website": "https://stakpak.dev"
  },
  "vtcode": {
    "registryId": "vtcode",
    "label": "VT Code",
    "description": "An open-source coding agent with LLM-native code understanding and robust shell safety. Supports multiple LLM providers with automatic failover and efficient context management.",
    "version": "0.175.1",
    "website": "https://github.com/vinhnx/VTCode/blob/main/docs/guides/zed-acp.md"
  },
  "code_assistant": {
    "registryId": "code-assistant",
    "label": "Code Assistant",
    "description": "An ACP agent with native provider and model configuration.",
    "version": "0.2.16",
    "website": "https://github.com/stippi/code-assistant/blob/main/docs/configuration.md"
  },
  "docker_cagent": {
    "registryId": "docker-cagent",
    "label": "Docker Agent",
    "description": "Docker's agent runtime configured through an agent YAML file.",
    "version": "1.158.0",
    "website": "https://docs.docker.com/ai/docker-agent/features/acp/"
  },
  "kiro": {
    "registryId": "kiro-cli",
    "label": "Kiro CLI",
    "description": "Kiro's native command-line agent through ACP.",
    "version": "2.28.0",
    "website": "https://kiro.dev/docs/cli/acp/"
  },
  "muse_code": {
    "registryId": "muse-code",
    "label": "Muse Code",
    "description": "Meta's coding agent and CLI",
    "version": "1.4.4",
    "website": "https://dev.meta.ai/docs/muse-code/"
  },
  "openhands": {
    "registryId": "openhands",
    "label": "OpenHands",
    "description": "OpenHands CLI with native LLM provider settings.",
    "version": "1.16.0",
    "website": "https://docs.openhands.dev/openhands/usage/cli/ide/overview"
  }
} as const;

export const ACP_AGENT_TYPES = [
  "agoragentic_acp",
  "amp_acp",
  "auggie",
  "autohand",
  "cline",
  "codebuddy_code",
  "cortex_code",
  "corust_agent",
  "crow_cli",
  "cursor",
  "deepagents",
  "devin",
  "dimcode",
  "dirac",
  "factory_droid",
  "fast_agent",
  "gemini",
  "github_copilot_cli",
  "glm_acp_agent",
  "antigravity_acp",
  "goose",
  "grok_build",
  "harn",
  "junie",
  "kilo",
  "kimchi",
  "minimax_code",
  "minion_code",
  "mistral_vibe",
  "nova",
  "poolside",
  "qoder",
  "qwen_code",
  "sigit",
  "stakpak",
  "vtcode",
  "code_assistant",
  "docker_cagent",
  "kiro",
  "openhands",
  "muse_code"
] as const;

export type AcpAgentType = (typeof ACP_AGENT_TYPES)[number];

/** Whether an identity uses the shared ACP runtime. */
export function isAcpAgentType(value: string): value is AcpAgentType {
  return Object.hasOwn(ACP_AGENTS, value);
}
