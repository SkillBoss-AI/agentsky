/** One credential or configuration input for a harness account setup. */
export interface AcpAccountField {
  key: string;
  label: string;
  kind: "secret" | "string" | "url" | "json" | "yaml" | "toml";
  required: boolean;
  source: string;
  file?: string;
  environment?: boolean;
  options?: Array<{ value: string; label: string }>;
}

/** A complete account choice, including provider configuration or native sign-in. */
export interface AcpSetupMode {
  id: string;
  label: string;
  fields: AcpAccountField[];
  source: string;
  env?: Record<string, string>;
  instructions?: string | string[];
  interactiveLogin?: boolean;
}

/** Account choices and upstream evidence; setup metadata does not imply successful authentication. */
export interface AcpAccountProfile {
  name: string;
  version: string | null;
  status: string;
  setupModes: AcpSetupMode[];
  files: Array<{ path: string; format: string; required?: boolean; source: string }>;
  notes: string[];
  sources: string[];
}

/** Shared provider setup metadata with sources and explicit evidence status. */
export const ACP_ACCOUNT_PROFILES: Record<string, AcpAccountProfile> = {
  "agoragentic_acp": {
    "name": "Agoragentic",
    "version": "1.3.0",
    "status": "upstream_unavailable",
    "setupModes": [],
    "files": [],
    "notes": [
      "Maintained upstream explicitly disowns the published agoragentic-mcp legacy relay; replacement is unpublished. Do not install it or collect AGORAGENTIC_API_KEY for it."
    ],
    "sources": [
      "https://github.com/rhein1/agoragentic-integrations"
    ]
  },
  "amp_acp": {
    "name": "Amp",
    "version": "0.9.0",
    "status": "documented",
    "setupModes": [
      {
        "id": "api_key",
        "label": "API key",
        "fields": [
          {
            "key": "AMP_API_KEY",
            "label": "Amp API key",
            "kind": "secret",
            "required": true,
            "source": "https://github.com/tao12345666333/amp-acp/blob/v0.9.0/README.md"
          }
        ],
        "source": "https://github.com/tao12345666333/amp-acp/blob/v0.9.0/README.md"
      }
    ],
    "files": [],
    "notes": [],
    "sources": [
      "https://github.com/tao12345666333/amp-acp",
      "https://github.com/tao12345666333/amp-acp/blob/v0.9.0/README.md"
    ]
  },
  "auggie": {
    "name": "Auggie CLI",
    "version": "0.36.0",
    "status": "documented",
    "setupModes": [
      {
        "id": "api_key",
        "label": "API key",
        "fields": [
          {
            "key": "AUGMENT_SESSION_AUTH",
            "label": "Augment session JSON",
            "kind": "json",
            "required": true,
            "source": "https://docs.augmentcode.com/cli/setup-auggie/authentication"
          }
        ],
        "source": "https://docs.augmentcode.com/cli/setup-auggie/authentication"
      }
    ],
    "files": [],
    "notes": [
      "Obtain session JSON from a local authenticated auggie token print."
    ],
    "sources": [
      "https://github.com/augmentcode/auggie",
      "https://docs.augmentcode.com/cli/setup-auggie/authentication"
    ]
  },
  "autohand": {
    "name": "Autohand Code",
    "version": "0.2.1",
    "status": "documented",
    "setupModes": [
      {
        "id": "configuration",
        "label": "Native configuration",
        "fields": [
          {
            "key": "file:.autohand/config.json",
            "label": "Autohand config.json",
            "kind": "json",
            "required": true,
            "file": ".autohand/config.json",
            "source": "https://github.com/autohandai/code-cli/blob/main/README.md"
          }
        ],
        "source": "https://github.com/autohandai/code-cli/blob/main/README.md",
        "instructions": "Import .autohand/config.json from a successful native Autohand login. This adapter requires the signed-in account configuration with a current login token; provider API keys alone are insufficient."
      }
    ],
    "files": [
      {
        "path": ".autohand/config.json",
        "format": "json",
        "required": true,
        "source": "https://github.com/autohandai/code-cli/blob/main/README.md"
      }
    ],
    "notes": [
      "The pinned ACP adapter checks auth.token and a future auth.expiresAt in the native config.json. Local initialize and session/new passed with synthetic login metadata; real provider authentication has not been tested."
    ],
    "sources": [
      "https://github.com/autohandai/autohand-acp",
      "https://github.com/autohandai/code-cli/blob/main/README.md"
    ]
  },
  "cline": {
    "name": "Cline",
    "version": "3.0.68",
    "status": "documented",
    "setupModes": [
      {
        "id": "configuration",
        "label": "Native configuration",
        "fields": [
          {
            "key": "file:.cline/data/settings/providers.json",
            "label": "Cline provider settings",
            "kind": "json",
            "required": true,
            "source": "https://docs.cline.bot/getting-started/config.md",
            "file": ".cline/data/settings/providers.json"
          },
          {
            "key": "file:.cline/data/globalState.json",
            "label": "Cline global settings",
            "kind": "json",
            "required": true,
            "source": "https://docs.cline.bot/getting-started/config.md",
            "file": ".cline/data/globalState.json"
          }
        ],
        "source": "https://docs.cline.bot/getting-started/config.md",
        "instructions": "Import these files from a Cline installation where your chosen provider and model are already configured."
      }
    ],
    "files": [
      {
        "path": ".cline/data/settings/providers.json",
        "format": "json",
        "required": true,
        "source": "https://docs.cline.bot/getting-started/config.md"
      },
      {
        "path": ".cline/data/globalState.json",
        "format": "json",
        "required": true,
        "source": "https://docs.cline.bot/getting-started/config.md"
      }
    ],
    "notes": [],
    "sources": [
      "https://github.com/cline/cline",
      "https://docs.cline.bot/getting-started/config.md",
      "https://github.com/cline/cline/blob/main/apps/cli/src/acp/auth.ts",
      "https://github.com/cline/cline/blob/main/apps/cli/src/tests/configs/claude-sonnet-4.6/data/settings/providers.json"
    ]
  },
  "codebuddy_code": {
    "name": "Codebuddy Code",
    "version": "2.161.4",
    "status": "documented",
    "setupModes": [
      {
        "id": "api_key",
        "label": "CodeBuddy API key",
        "fields": [
          {
            "key": "CODEBUDDY_API_KEY",
            "label": "CodeBuddy API key",
            "kind": "secret",
            "required": true,
            "source": "https://www.codebuddy.ai/docs/cli/settings"
          }
        ],
        "source": "https://www.codebuddy.ai/docs/cli/settings"
      },
      {
        "id": "auth_token",
        "label": "CodeBuddy access token",
        "fields": [
          {
            "key": "CODEBUDDY_AUTH_TOKEN",
            "label": "CodeBuddy access token",
            "kind": "secret",
            "required": true,
            "source": "https://www.codebuddy.ai/docs/cli/settings"
          }
        ],
        "source": "https://www.codebuddy.ai/docs/cli/settings"
      }
    ],
    "files": [],
    "notes": [],
    "sources": [
      "https://www.codebuddy.cn/cli/",
      "https://www.codebuddy.ai/docs/cli/settings"
    ]
  },
  "cortex_code": {
    "name": "Cortex Code",
    "version": "1.1.104",
    "status": "documented",
    "setupModes": [
      {
        "id": "configuration",
        "label": "Native configuration",
        "fields": [
          {
            "key": "file:.snowflake/connections.toml",
            "label": "Snowflake connections",
            "kind": "toml",
            "required": true,
            "source": "https://docs.snowflake.com/en/user-guide/cortex-code/cortex-code-acp",
            "file": ".snowflake/connections.toml"
          },
          {
            "key": "file:.snowflake/cortex/settings.json",
            "label": "Cortex settings",
            "kind": "json",
            "required": true,
            "source": "https://docs.snowflake.com/en/user-guide/cortex-code/cortex-code-acp",
            "file": ".snowflake/cortex/settings.json"
          }
        ],
        "source": "https://docs.snowflake.com/en/user-guide/cortex-code/cortex-code-acp",
        "instructions": "Import a connection using a Snowflake programmatic access token. Set cortexAgentConnectionName in Cortex settings to the connection name. Browser SSO connections require a separate native sign-in and cannot complete from this form."
      }
    ],
    "files": [
      {
        "path": ".snowflake/connections.toml",
        "format": "toml",
        "required": true,
        "source": "https://docs.snowflake.com/en/user-guide/cortex-code/cortex-code-acp"
      },
      {
        "path": ".snowflake/cortex/settings.json",
        "format": "json",
        "required": true,
        "source": "https://docs.snowflake.com/en/user-guide/cortex-code/cortex-code-acp"
      }
    ],
    "notes": [
      "ACP mode does not prompt for authentication. The Snowflake account must have the required Cortex roles and model access."
    ],
    "sources": [
      "https://docs.snowflake.com/en/user-guide/cortex-code/cortex-code",
      "https://docs.snowflake.com/en/user-guide/cortex-code/cortex-code-acp",
      "https://docs.snowflake.com/en/user-guide/cortex-code/cli-reference"
    ]
  },
  "corust_agent": {
    "name": "Corust Agent",
    "version": "0.6.0",
    "status": "documented",
    "setupModes": [
      {
        "id": "api_key",
        "label": "API key",
        "fields": [
          {
            "key": "CORUST_API_KEY",
            "label": "Corust API key",
            "kind": "secret",
            "required": true,
            "source": "https://github.com/Corust-ai/corust-agent-release"
          }
        ],
        "source": "https://github.com/Corust-ai/corust-agent-release",
        "instructions": "Supply your Corust API key. Start a new task after saving these settings."
      }
    ],
    "files": [],
    "notes": [
      "The pinned v0.6.0 executable recognizes CORUST_API_KEY. Local initialize and session/new passed with a synthetic key and networking disabled. Real provider authentication and model execution have not been tested."
    ],
    "sources": [
      "https://github.com/Corust-ai/corust-agent-release"
    ]
  },
  "crow_cli": {
    "name": "crow-cli",
    "version": "0.1.46",
    "status": "documented",
    "setupModes": [
      {
        "id": "configuration",
        "label": "Native configuration",
        "fields": [
          {
            "key": "file:.agents/crow/config.yaml",
            "label": "Crow provider and model configuration",
            "kind": "yaml",
            "required": true,
            "file": ".agents/crow/config.yaml",
            "source": "https://github.com/crow-cli/crow-cli/blob/main/README.md"
          }
        ],
        "source": "https://github.com/crow-cli/crow-cli/blob/main/README.md"
      }
    ],
    "files": [
      {
        "path": ".agents/crow/config.yaml",
        "format": "yaml",
        "required": true,
        "source": "https://github.com/crow-cli/crow-cli/blob/main/README.md"
      }
    ],
    "notes": [
      "Configuration supports provider api_key values. If using ${ENV_VAR} references, supply those variables separately or use explicit credentials in the encrypted configuration upload. Backing MCP services may require separate deployment."
    ],
    "sources": [
      "https://github.com/crow-cli/crow-cli",
      "https://github.com/crow-cli/crow-cli/blob/main/README.md"
    ]
  },
  "cursor": {
    "name": "Cursor",
    "version": "2026.10.01",
    "status": "documented",
    "setupModes": [
      {
        "id": "api_key",
        "label": "API key",
        "fields": [
          {
            "key": "CURSOR_API_KEY",
            "label": "Cursor API key",
            "kind": "secret",
            "required": true,
            "source": "https://cursor.com/docs/cli/acp"
          }
        ],
        "source": "https://cursor.com/docs/cli/acp"
      },
      {
        "id": "browser_login",
        "label": "Sign in with Cursor",
        "fields": [],
        "source": "https://cursor.com/docs/cli/acp",
        "interactiveLogin": true,
        "instructions": "Start the first task, open the displayed sign-in link, and sign in to your Cursor account. The task continues after sign-in finishes."
      }
    ],
    "files": [],
    "notes": [],
    "sources": [
      "https://cursor.com/docs/cli/acp"
    ]
  },
  "deepagents": {
    "name": "DeepAgents",
    "version": "0.1.34",
    "status": "documented",
    "setupModes": [
      {
        "id": "anthropic",
        "label": "Anthropic API key",
        "fields": [
          {
            "key": "ANTHROPIC_API_KEY",
            "label": "Anthropic API key",
            "kind": "secret",
            "required": true,
            "source": "https://github.com/langchain-ai/deepagentsjs/blob/main/libs/acp/README.md"
          }
        ],
        "source": "https://github.com/langchain-ai/deepagentsjs/blob/main/libs/acp/README.md"
      }
    ],
    "files": [],
    "notes": [],
    "sources": [
      "https://github.com/langchain-ai/deepagentsjs",
      "https://github.com/langchain-ai/deepagentsjs/blob/main/libs/acp/README.md"
    ]
  },
  "devin": {
    "name": "Devin",
    "version": "3000.11.3",
    "status": "documented",
    "setupModes": [
      {
        "id": "api_key",
        "label": "API key",
        "fields": [
          {
            "key": "WINDSURF_API_KEY",
            "label": "Devin / Windsurf API key",
            "kind": "secret",
            "required": true,
            "source": "https://docs.devin.ai/cli/reference/commands#devin-acp"
          }
        ],
        "source": "https://docs.devin.ai/cli/reference/commands#devin-acp"
      }
    ],
    "files": [],
    "notes": [
      "DEVIN_API_KEY is not the documented CLI credential."
    ],
    "sources": [
      "https://github.com/CognitionAI/devin-cli",
      "https://docs.devin.ai/cli/reference/commands#devin-acp"
    ]
  },
  "dimcode": {
    "name": "DimCode",
    "version": "0.5.16",
    "status": "documented",
    "setupModes": [
      {
        "id": "configuration",
        "label": "Native configuration",
        "fields": [
          {
            "key": "file:.dimcode/v2/config.json",
            "label": "DimCode configuration",
            "kind": "json",
            "required": true,
            "source": "https://www.npmjs.com/package/dimcode/v/0.5.2",
            "file": ".dimcode/v2/config.json"
          },
          {
            "key": "file:.dimcode/v2/providers.json",
            "label": "DimCode providers",
            "kind": "json",
            "required": true,
            "source": "https://www.npmjs.com/package/dimcode/v/0.5.2",
            "file": ".dimcode/v2/providers.json"
          },
          {
            "key": "file:.dimcode/v2/auth.json",
            "label": "DimCode account credentials (optional)",
            "kind": "json",
            "required": false,
            "source": "https://www.npmjs.com/package/dimcode/v/0.5.2",
            "file": ".dimcode/v2/auth.json"
          }
        ],
        "source": "https://www.npmjs.com/package/dimcode/v/0.5.2",
        "instructions": "Import the configuration and providers from an existing DimCode setup. Include account credentials if that setup uses cloud features."
      }
    ],
    "files": [
      {
        "path": ".dimcode/v2/config.json",
        "format": "json",
        "required": true,
        "source": "https://www.npmjs.com/package/dimcode/v/0.5.2"
      },
      {
        "path": ".dimcode/v2/providers.json",
        "format": "json",
        "required": true,
        "source": "https://www.npmjs.com/package/dimcode/v/0.5.2"
      },
      {
        "path": ".dimcode/v2/auth.json",
        "format": "json",
        "required": false,
        "source": "https://www.npmjs.com/package/dimcode/v/0.5.2"
      }
    ],
    "notes": [
      "The pinned npm README documents these native files. Provider credential portability and authenticated ACP operation still require runtime verification."
    ],
    "sources": [
      "https://dimcode.dev/docs/acp.html",
      "https://www.npmjs.com/package/dimcode/v/0.5.2"
    ]
  },
  "dirac": {
    "name": "Dirac",
    "version": "0.5.18",
    "status": "documented",
    "setupModes": [
      {
        "id": "provider",
        "label": "Provider account",
        "fields": [
          {
            "key": "DIRAC_PROVIDER",
            "label": "Provider",
            "kind": "string",
            "required": true,
            "source": "https://github.com/dirac-run/dirac/blob/main/README.md"
          },
          {
            "key": "DIRAC_MODEL",
            "label": "Model",
            "kind": "string",
            "required": true,
            "source": "https://github.com/dirac-run/dirac/blob/main/README.md"
          },
          {
            "key": "DIRAC_API_KEY",
            "label": "Provider API key",
            "kind": "secret",
            "required": true,
            "source": "https://github.com/dirac-run/dirac/blob/main/README.md"
          },
          {
            "key": "DIRAC_BASE_URL",
            "label": "Provider base URL",
            "kind": "url",
            "required": false,
            "source": "https://github.com/dirac-run/dirac/blob/main/README.md"
          }
        ],
        "source": "https://github.com/dirac-run/dirac/blob/main/README.md"
      }
    ],
    "files": [],
    "notes": [],
    "sources": [
      "https://github.com/dirac-run/dirac",
      "https://github.com/dirac-run/dirac/blob/main/README.md"
    ]
  },
  "factory_droid": {
    "name": "Factory Droid",
    "version": "0.234.0",
    "status": "documented",
    "setupModes": [
      {
        "id": "api_key",
        "label": "API key",
        "fields": [
          {
            "key": "FACTORY_API_KEY",
            "label": "Factory API key",
            "kind": "secret",
            "required": true,
            "source": "https://docs.factory.ai/cli/droid-exec/overview"
          }
        ],
        "source": "https://docs.factory.ai/cli/droid-exec/overview"
      }
    ],
    "files": [],
    "notes": [],
    "sources": [
      "https://factory.ai/product/cli",
      "https://docs.factory.ai/cli/droid-exec/overview"
    ]
  },
  "fast_agent": {
    "name": "fast-agent",
    "version": "0.10.42",
    "status": "documented",
    "setupModes": [
      {
        "id": "anthropic",
        "label": "Anthropic",
        "fields": [
          {
            "key": "ANTHROPIC_API_KEY",
            "label": "Anthropic API key",
            "kind": "secret",
            "required": true,
            "source": "https://fast-agent.ai/models/providers/anthropic/"
          },
          {
            "key": "FAST_AGENT_MODEL",
            "label": "Model",
            "kind": "string",
            "required": true,
            "source": "https://fast-agent.ai/models/providers/anthropic/"
          }
        ],
        "source": "https://fast-agent.ai/models/providers/anthropic/",
        "instructions": "Choose a fast-agent model string for the selected provider. A model is required for unattended sessions."
      },
      {
        "id": "openai",
        "label": "OpenAI",
        "fields": [
          {
            "key": "OPENAI_API_KEY",
            "label": "OpenAI API key",
            "kind": "secret",
            "required": true,
            "source": "https://fast-agent.ai/models/providers/openai/"
          },
          {
            "key": "FAST_AGENT_MODEL",
            "label": "Model",
            "kind": "string",
            "required": true,
            "source": "https://fast-agent.ai/models/providers/openai/"
          }
        ],
        "source": "https://fast-agent.ai/models/providers/openai/",
        "instructions": "Choose a fast-agent model string for the selected provider. A model is required for unattended sessions."
      }
    ],
    "files": [],
    "notes": [],
    "sources": [
      "https://github.com/evalstate/fast-agent",
      "https://fast-agent.ai/models/providers/anthropic/",
      "https://fast-agent.ai/models/providers/openai/"
    ]
  },
  "gemini": {
    "name": "Gemini CLI",
    "version": "0.62.0",
    "status": "documented",
    "setupModes": [
      {
        "id": "api_key",
        "label": "API key",
        "fields": [
          {
            "key": "GEMINI_API_KEY",
            "label": "Gemini API key",
            "kind": "secret",
            "required": true,
            "source": "https://github.com/google-gemini/gemini-cli/blob/main/README.md"
          }
        ],
        "source": "https://github.com/google-gemini/gemini-cli/blob/main/README.md"
      }
    ],
    "files": [],
    "notes": [],
    "sources": [
      "https://github.com/google-gemini/gemini-cli",
      "https://github.com/google-gemini/gemini-cli/blob/main/README.md"
    ]
  },
  "github_copilot_cli": {
    "name": "GitHub Copilot",
    "version": "1.0.92",
    "status": "documented",
    "setupModes": [
      {
        "id": "api_key",
        "label": "API key",
        "fields": [
          {
            "key": "GH_TOKEN",
            "label": "GitHub fine-grained personal access token",
            "kind": "secret",
            "required": true,
            "source": "https://github.com/github/copilot-cli/blob/main/README.md"
          }
        ],
        "source": "https://github.com/github/copilot-cli/blob/main/README.md"
      }
    ],
    "files": [],
    "notes": [
      "Token requires Copilot Requests permission and a Copilot entitlement. GITHUB_TOKEN is also accepted; GH_TOKEN takes precedence."
    ],
    "sources": [
      "https://github.com/github/copilot-cli",
      "https://github.com/github/copilot-cli/blob/main/README.md"
    ]
  },
  "glm_acp_agent": {
    "name": "GLM Agent",
    "version": "1.14.0",
    "status": "documented",
    "setupModes": [
      {
        "id": "api_key",
        "label": "API key",
        "fields": [
          {
            "key": "Z_AI_API_KEY",
            "label": "Z.AI Coding Plan API key",
            "kind": "secret",
            "required": true,
            "source": "https://github.com/stefandevo/glm-acp-agent/blob/main/README.md"
          }
        ],
        "source": "https://github.com/stefandevo/glm-acp-agent/blob/main/README.md"
      }
    ],
    "files": [],
    "notes": [
      "Requires Coding Plan-compatible service, not general Z.AI resource-package billing."
    ],
    "sources": [
      "https://github.com/stefandevo/glm-acp-agent",
      "https://github.com/stefandevo/glm-acp-agent/blob/main/README.md"
    ]
  },
  "antigravity_acp": {
    "name": "Google Antigravity",
    "version": "1.3.0",
    "status": "documented",
    "setupModes": [
      {
        "id": "gemini_api_key",
        "label": "Gemini API key",
        "fields": [
          {
            "key": "GEMINI_API_KEY",
            "label": "Gemini API key",
            "kind": "secret",
            "required": true,
            "source": "https://zed.dev/acp/agent/antigravity-acp"
          },
          {
            "key": "file:.gemini/antigravity-acp/settings.json",
            "label": "Antigravity account settings",
            "kind": "json",
            "required": true,
            "file": ".gemini/antigravity-acp/settings.json",
            "source": "https://zed.dev/acp/agent/antigravity-acp"
          }
        ],
        "source": "https://zed.dev/acp/agent/antigravity-acp",
        "instructions": "Set auth.type to gemini-api-key in the settings JSON and supply your Gemini API key."
      }
    ],
    "files": [
      {
        "path": ".gemini/antigravity-acp/settings.json",
        "format": "json",
        "required": true,
        "source": "https://zed.dev/acp/agent/antigravity-acp"
      }
    ],
    "notes": [
      "The pinned ACP 1.3.0 binary passed local Linux ARM64 initialization and a real Gemini API-key acceptance: two paid turns, a native file-tool round trip, same-session resume, and memory recall.",
      "The pinned binary requires IPv6 loopback (::1). Local initialization and authenticated acceptance passed after enabling IPv6 loopback; sandbox-provider compatibility still requires release-template evidence."
    ],
    "sources": [
      "https://antigravity.google/docs/ide/extensions",
      "https://zed.dev/acp/agent/antigravity-acp"
    ]
  },
  "goose": {
    "name": "goose",
    "version": "1.53.0",
    "status": "documented",
    "setupModes": [
      {
        "id": "anthropic",
        "label": "Anthropic",
        "fields": [
          {
            "key": "ANTHROPIC_API_KEY",
            "label": "Anthropic API key",
            "kind": "secret",
            "required": true,
            "source": "https://raw.githubusercontent.com/block/goose/main/documentation/docs/getting-started/providers.md"
          },
          {
            "key": "GOOSE_MODEL",
            "label": "Model",
            "kind": "string",
            "required": true,
            "source": "https://raw.githubusercontent.com/block/goose/main/documentation/docs/getting-started/providers.md"
          }
        ],
        "source": "https://raw.githubusercontent.com/block/goose/main/documentation/docs/getting-started/providers.md",
        "env": {
          "GOOSE_PROVIDER": "anthropic"
        }
      },
      {
        "id": "openai",
        "label": "OpenAI",
        "fields": [
          {
            "key": "OPENAI_API_KEY",
            "label": "OpenAI API key",
            "kind": "secret",
            "required": true,
            "source": "https://raw.githubusercontent.com/block/goose/main/documentation/docs/getting-started/providers.md"
          },
          {
            "key": "GOOSE_MODEL",
            "label": "Model",
            "kind": "string",
            "required": true,
            "source": "https://raw.githubusercontent.com/block/goose/main/documentation/docs/getting-started/providers.md"
          }
        ],
        "source": "https://raw.githubusercontent.com/block/goose/main/documentation/docs/getting-started/providers.md",
        "env": {
          "GOOSE_PROVIDER": "openai"
        }
      }
    ],
    "files": [],
    "notes": [],
    "sources": [
      "https://github.com/block/goose",
      "https://raw.githubusercontent.com/block/goose/main/documentation/docs/getting-started/providers.md"
    ]
  },
  "grok_build": {
    "name": "Grok Build",
    "version": "1.0.49",
    "status": "documented",
    "setupModes": [
      {
        "id": "api_key",
        "label": "xAI API key",
        "fields": [
          {
            "key": "XAI_API_KEY",
            "label": "xAI API key",
            "kind": "secret",
            "required": true,
            "source": "https://www.npmjs.com/package/@xai-official/grok/v/1.0.30"
          }
        ],
        "source": "https://www.npmjs.com/package/@xai-official/grok/v/1.0.30"
      }
    ],
    "files": [],
    "notes": [],
    "sources": [
      "https://x.ai/cli",
      "https://www.npmjs.com/package/@xai-official/grok/v/1.0.30"
    ]
  },
  "harn": {
    "name": "Harn",
    "version": "0.10.157",
    "status": "documented",
    "setupModes": [
      {
        "id": "provider_environment",
        "label": "Provider environment",
        "fields": [
          {
            "key": "provider_environment",
            "label": "Provider environment JSON",
            "kind": "json",
            "required": true,
            "source": "https://raw.githubusercontent.com/burin-labs/harn/main/docs/src/provider-setup.md",
            "environment": true
          }
        ],
        "source": "https://raw.githubusercontent.com/burin-labs/harn/main/docs/src/provider-setup.md",
        "instructions": "Import a JSON object of provider-documented environment-variable names and string values. Include the credentials for the provider selected by your native Harn configuration. This imports environment values; it does not perform login or select a model automatically."
      }
    ],
    "files": [],
    "notes": [],
    "sources": [
      "https://github.com/burin-labs/harn",
      "https://raw.githubusercontent.com/burin-labs/harn/main/docs/src/provider-setup.md"
    ]
  },
  "junie": {
    "name": "Junie",
    "version": "3419.24.0",
    "status": "documented",
    "setupModes": [
      {
        "id": "api_key",
        "label": "Junie API key",
        "fields": [
          {
            "key": "JUNIE_API_KEY",
            "label": "Junie API key",
            "kind": "secret",
            "required": true,
            "source": "https://junie.jetbrains.com/docs/junie-cli.html"
          }
        ],
        "source": "https://junie.jetbrains.com/docs/junie-cli.html"
      }
    ],
    "files": [],
    "notes": [
      "The integration passes this secret through Junie’s documented --auth argument. The upstream documentation does not establish automatic environment-variable consumption."
    ],
    "sources": [
      "https://github.com/JetBrains/junie-acp-release",
      "https://junie.jetbrains.com/docs/junie-cli.html"
    ]
  },
  "kilo": {
    "name": "Kilo",
    "version": "7.8.3",
    "status": "documented",
    "setupModes": [
      {
        "id": "configuration",
        "label": "Native configuration",
        "fields": [
          {
            "key": "file:.config/kilo/kilo.json",
            "label": "Kilo configuration",
            "kind": "json",
            "required": true,
            "source": "https://kilo.ai/docs/code-with-ai/platforms/cli",
            "file": ".config/kilo/kilo.json"
          },
          {
            "key": "provider_environment",
            "label": "Provider environment JSON",
            "kind": "json",
            "required": false,
            "source": "https://kilo.ai/docs/code-with-ai/platforms/cli",
            "environment": true
          }
        ],
        "source": "https://kilo.ai/docs/code-with-ai/platforms/cli",
        "instructions": "Import a Kilo configuration selecting your provider and model. Supply provider credentials inline or import the documented environment variables referenced by the configuration."
      }
    ],
    "files": [
      {
        "path": ".config/kilo/kilo.json",
        "format": "json",
        "required": true,
        "source": "https://kilo.ai/docs/code-with-ai/platforms/cli"
      }
    ],
    "notes": [],
    "sources": [
      "https://github.com/Kilo-Org/kilocode",
      "https://kilo.ai/docs/code-with-ai/platforms/cli"
    ]
  },
  "kimchi": {
    "name": "Kimchi",
    "version": "1.6.0",
    "status": "documented",
    "setupModes": [
      {
        "id": "api_key",
        "label": "API key",
        "fields": [
          {
            "key": "KIMCHI_API_KEY",
            "label": "Kimchi API key",
            "kind": "secret",
            "required": true,
            "source": "https://github.com/getkimchi/kimchi/blob/main/README.md"
          }
        ],
        "source": "https://github.com/getkimchi/kimchi/blob/main/README.md"
      }
    ],
    "files": [],
    "notes": [],
    "sources": [
      "https://github.com/getkimchi/kimchi",
      "https://github.com/getkimchi/kimchi/blob/main/README.md"
    ]
  },
  "minimax_code": {
    "name": "MiniMax Code",
    "version": "0.6.4",
    "status": "documented",
    "setupModes": [
      {
        "id": "configuration",
        "label": "Native configuration",
        "fields": [
          {
            "key": "file:.minimax/config.yaml",
            "label": "MiniMax Code configuration",
            "kind": "yaml",
            "required": true,
            "source": "https://www.npmjs.com/package/@minimax-ai/code/v/0.2.7",
            "file": ".minimax/config.yaml"
          },
          {
            "key": "file:.minimax/local-runtime.auth.json",
            "label": "MiniMax Code account credentials",
            "kind": "json",
            "required": true,
            "source": "https://www.npmjs.com/package/@minimax-ai/code/v/0.2.7",
            "file": ".minimax/local-runtime.auth.json"
          }
        ],
        "source": "https://www.npmjs.com/package/@minimax-ai/code/v/0.2.7",
        "instructions": "Import these files from a signed-in MiniMax Code installation using its default profile. Reconnect with fresh files when account credentials expire."
      }
    ],
    "files": [
      {
        "path": ".minimax/config.yaml",
        "format": "yaml",
        "required": true,
        "source": "https://www.npmjs.com/package/@minimax-ai/code/v/0.2.7"
      },
      {
        "path": ".minimax/local-runtime.auth.json",
        "format": "json",
        "required": true,
        "source": "https://www.npmjs.com/package/@minimax-ai/code/v/0.2.7"
      }
    ],
    "notes": [
      "Paths and versioned auth shape were read from the pinned npm bundle. The native browser login uses a localhost callback and is not exposed as a remote device-login flow."
    ],
    "sources": [
      "https://agent.minimax.io",
      "https://www.npmjs.com/package/@minimax-ai/code/v/0.2.7"
    ]
  },
  "minion_code": {
    "name": "Minion Code",
    "version": "0.1.44",
    "status": "documented",
    "setupModes": [
      {
        "id": "configuration",
        "label": "Native configuration",
        "fields": [
          {
            "key": "file:.minion/credentials.json",
            "label": "Minion Code account credentials",
            "kind": "json",
            "required": true,
            "source": "https://github.com/femto/minion-code/blob/main/minion_code/acp_server/auth.py",
            "file": ".minion/credentials.json"
          }
        ],
        "source": "https://github.com/femto/minion-code/blob/main/minion_code/acp_server/auth.py",
        "instructions": "Import credentials from your configured Minion Code ACP account. The file includes the provider, endpoint, and default model."
      }
    ],
    "files": [
      {
        "path": ".minion/credentials.json",
        "format": "json",
        "required": true,
        "source": "https://github.com/femto/minion-code/blob/main/minion_code/acp_server/auth.py"
      }
    ],
    "notes": [
      "The ACP credential store reads this file directly. Its OpenRouter OAuth flow uses a localhost callback, so this integration imports native credentials."
    ],
    "sources": [
      "https://github.com/femto/minion-code",
      "https://github.com/femto/minion-code/blob/main/minion_code/acp_server/auth.py"
    ]
  },
  "mistral_vibe": {
    "name": "Mistral Vibe",
    "version": "2.25.8",
    "status": "documented",
    "setupModes": [
      {
        "id": "api_key",
        "label": "API key",
        "fields": [
          {
            "key": "MISTRAL_API_KEY",
            "label": "Mistral API key",
            "kind": "secret",
            "required": true,
            "source": "https://github.com/mistralai/mistral-vibe/blob/main/README.md"
          }
        ],
        "source": "https://github.com/mistralai/mistral-vibe/blob/main/README.md"
      }
    ],
    "files": [],
    "notes": [],
    "sources": [
      "https://github.com/mistralai/mistral-vibe",
      "https://github.com/mistralai/mistral-vibe/blob/main/README.md"
    ]
  },
  "poolside": {
    "name": "Poolside",
    "version": "1.0.16",
    "status": "documented",
    "setupModes": [
      {
        "id": "standalone",
        "label": "Standalone provider",
        "fields": [
          {
            "key": "POOLSIDE_API_KEY",
            "label": "Provider API key",
            "kind": "secret",
            "required": true,
            "source": "https://github.com/poolsideai/pool/blob/main/README.md"
          },
          {
            "key": "POOLSIDE_STANDALONE_BASE_URL",
            "label": "Provider base URL",
            "kind": "url",
            "required": true,
            "source": "https://github.com/poolsideai/pool/blob/main/README.md"
          }
        ],
        "source": "https://github.com/poolsideai/pool/blob/main/README.md"
      }
    ],
    "files": [],
    "notes": [],
    "sources": [
      "https://github.com/poolsideai/pool",
      "https://github.com/poolsideai/pool/blob/main/README.md"
    ]
  },
  "qoder": {
    "name": "Qoder CLI",
    "version": "1.1.65",
    "status": "documented",
    "setupModes": [
      {
        "id": "api_key",
        "label": "API key",
        "fields": [
          {
            "key": "QODER_PERSONAL_ACCESS_TOKEN",
            "label": "Qoder personal access token",
            "kind": "secret",
            "required": true,
            "source": "https://docs.qoder.com/cli/authentication"
          }
        ],
        "source": "https://docs.qoder.com/cli/authentication"
      }
    ],
    "files": [],
    "notes": [],
    "sources": [
      "https://qoder.com",
      "https://docs.qoder.com/cli/authentication"
    ]
  },
  "qwen_code": {
    "name": "Qwen Code",
    "version": "0.25.0",
    "status": "documented",
    "setupModes": [
      {
        "id": "openai_compatible",
        "label": "OpenAI-compatible provider",
        "fields": [
          {
            "key": "OPENAI_API_KEY",
            "label": "Provider API key",
            "kind": "secret",
            "required": true,
            "source": "https://qwenlm.github.io/qwen-code-docs/en/users/configuration/auth/"
          },
          {
            "key": "OPENAI_BASE_URL",
            "label": "Provider base URL",
            "kind": "url",
            "required": true,
            "source": "https://qwenlm.github.io/qwen-code-docs/en/users/configuration/auth/"
          },
          {
            "key": "OPENAI_MODEL",
            "label": "Model",
            "kind": "string",
            "required": true,
            "source": "https://qwenlm.github.io/qwen-code-docs/en/users/configuration/auth/"
          }
        ],
        "source": "https://qwenlm.github.io/qwen-code-docs/en/users/configuration/auth/"
      }
    ],
    "files": [],
    "notes": [],
    "sources": [
      "https://github.com/QwenLM/qwen-code",
      "https://qwenlm.github.io/qwen-code-docs/en/users/configuration/auth/"
    ]
  },
  "sigit": {
    "name": "siGit Code",
    "version": "1.6.2",
    "status": "documented",
    "setupModes": [
      {
        "id": "local",
        "label": "Local model",
        "fields": [],
        "source": "https://github.com/getsigit/sigit/blob/main/README.md",
        "instructions": "The first task downloads its local model and may take longer to start."
      }
    ],
    "files": [],
    "notes": [
      "Runs a local GGUF model and downloads roughly1–2GB on first launch; no API key. Runtime model availability, memory, and CPU suitability require post-push verification."
    ],
    "sources": [
      "https://github.com/getsigit/sigit",
      "https://github.com/getsigit/sigit/blob/main/README.md"
    ]
  },
  "stakpak": {
    "name": "Stakpak",
    "version": "0.3.88",
    "status": "documented",
    "setupModes": [
      {
        "id": "api_key",
        "label": "API key",
        "fields": [
          {
            "key": "STAKPAK_API_KEY",
            "label": "Stakpak API key",
            "kind": "secret",
            "required": true,
            "source": "https://github.com/stakpak/agent/blob/main/README.md"
          }
        ],
        "source": "https://github.com/stakpak/agent/blob/main/README.md"
      }
    ],
    "files": [],
    "notes": [],
    "sources": [
      "https://github.com/stakpak/agent",
      "https://github.com/stakpak/agent/blob/main/README.md"
    ]
  },
  "vtcode": {
    "name": "VT Code",
    "version": "0.172.4",
    "status": "documented",
    "setupModes": [
      {
        "id": "openrouter",
        "label": "OpenRouter API key",
        "fields": [
          {
            "key": "OPENROUTER_API_KEY",
            "label": "OpenRouter API key",
            "kind": "secret",
            "required": true,
            "source": "https://raw.githubusercontent.com/vinhnx/VTCode/main/docs/config/CONFIG_FIELD_REFERENCE.md"
          }
        ],
        "source": "https://raw.githubusercontent.com/vinhnx/VTCode/main/docs/config/CONFIG_FIELD_REFERENCE.md",
        "instructions": "Uses VTCode’s documented default OpenRouter provider and model. A key must have access to the configured model."
      }
    ],
    "files": [],
    "notes": [],
    "sources": [
      "https://github.com/vinhnx/VTCode",
      "https://raw.githubusercontent.com/vinhnx/VTCode/main/docs/config/CONFIG_FIELD_REFERENCE.md"
    ]
  },
  "blackbox": {
    "name": "Blackbox AI",
    "version": null,
    "status": "upstream_unavailable",
    "setupModes": [],
    "files": [],
    "notes": [
      "The official installer release API returned HTTP 404; no pinned runnable distribution is currently available."
    ],
    "sources": [
      "https://docs.blackbox.ai/features/blackbox-cli/getting-started"
    ]
  },
  "code_assistant": {
    "name": "Code Assistant",
    "version": "0.2.16",
    "status": "documented",
    "setupModes": [
      {
        "id": "configuration",
        "label": "Native configuration",
        "fields": [
          {
            "key": "file:.config/code-assistant/providers.json",
            "label": "Provider credentials and endpoints",
            "kind": "json",
            "required": true,
            "file": ".config/code-assistant/providers.json",
            "source": "https://github.com/stippi/code-assistant/blob/v0.2.15/docs/configuration.md"
          },
          {
            "key": "file:.config/code-assistant/models.json",
            "label": "Model configuration",
            "kind": "json",
            "required": true,
            "file": ".config/code-assistant/models.json",
            "source": "https://github.com/stippi/code-assistant/blob/v0.2.15/docs/configuration.md"
          }
        ],
        "source": "https://github.com/stippi/code-assistant/blob/v0.2.15/docs/configuration.md"
      }
    ],
    "files": [
      {
        "path": ".config/code-assistant/providers.json",
        "format": "json",
        "required": true,
        "source": "https://github.com/stippi/code-assistant/blob/v0.2.15/docs/configuration.md"
      },
      {
        "path": ".config/code-assistant/models.json",
        "format": "json",
        "required": true,
        "source": "https://github.com/stippi/code-assistant/blob/v0.2.15/docs/configuration.md"
      }
    ],
    "notes": [],
    "sources": [
      "https://github.com/stippi/code-assistant",
      "https://github.com/stippi/code-assistant/blob/v0.2.15/docs/configuration.md"
    ]
  },
  "docker_cagent": {
    "name": "Docker's cagent",
    "version": "1.148.0",
    "status": "documented",
    "setupModes": [
      {
        "id": "configuration",
        "label": "Native configuration",
        "fields": [
          {
            "key": "file:.config/docker-agent/agent.yaml",
            "label": "Docker Agent configuration",
            "kind": "yaml",
            "required": true,
            "file": ".config/docker-agent/agent.yaml",
            "source": "https://docs.docker.com/ai/docker-agent/features/acp/"
          },
          {
            "key": "provider_environment",
            "label": "Provider environment JSON",
            "kind": "json",
            "required": true,
            "source": "https://docs.docker.com/ai/docker-agent/reference/config/",
            "environment": true
          }
        ],
        "source": "https://docs.docker.com/ai/docker-agent/features/acp/",
        "instructions": "Import the agent YAML and a JSON object of the provider’s documented environment variables and string values. Docker Agent reads API keys from environment variables, not YAML."
      }
    ],
    "files": [
      {
        "path": ".config/docker-agent/agent.yaml",
        "format": "yaml",
        "required": true,
        "source": "https://docs.docker.com/ai/docker-agent/features/acp/"
      }
    ],
    "notes": [
      "The configuration file path is passed explicitly to serve acp. Docker Agent reads provider credentials from the imported environment. Docker-dependent tools still require an accessible Docker engine."
    ],
    "sources": [
      "https://github.com/docker/docker-agent",
      "https://docs.docker.com/ai/docker-agent/features/acp/",
      "https://docs.docker.com/ai/docker-agent/reference/config/"
    ]
  },
  "kiro": {
    "name": "Kiro CLI",
    "version": "2.27.1",
    "status": "documented",
    "setupModes": [
      {
        "id": "api_key",
        "label": "API key",
        "fields": [
          {
            "key": "KIRO_API_KEY",
            "label": "Kiro API key",
            "kind": "secret",
            "required": true,
            "source": "https://kiro.dev/docs/getting-started/authentication/"
          }
        ],
        "source": "https://kiro.dev/docs/getting-started/authentication/"
      }
    ],
    "files": [],
    "notes": [
      "Kiro API keys require a supported paid plan; organization administrators may need to enable them. API-key support for the pinned ACP execution remains to be tested after the push."
    ],
    "sources": [
      "https://kiro.dev/docs/cli/acp/",
      "https://kiro.dev/docs/getting-started/authentication/"
    ]
  },
  "muse_code": {
    "name": "Muse Code",
    "version": "1.4.3",
    "status": "documented",
    "setupModes": [
      {
        "id": "api_key",
        "label": "API key",
        "fields": [
          {
            "key": "META_API_KEY",
            "label": "Meta API key",
            "kind": "secret",
            "required": true,
            "source": "https://dev.meta.ai/docs/muse-code/"
          }
        ],
        "source": "https://dev.meta.ai/docs/muse-code/"
      }
    ],
    "files": [],
    "notes": [
      "Muse Code runs through a community ACP adapter in front of Meta's own host binary. An authenticated turn has not been exercised."
    ],
    "sources": [
      "https://dev.meta.ai/docs/muse-code/",
      "https://github.com/bex-co/muse-code-acp"
    ]
  },
  "openhands": {
    "name": "OpenHands",
    "version": "1.16.0",
    "status": "documented",
    "setupModes": [
      {
        "id": "configuration",
        "label": "Native configuration",
        "fields": [
          {
            "key": "file:.openhands/agent_settings.json",
            "label": "OpenHands agent_settings.json",
            "kind": "json",
            "required": true,
            "file": ".openhands/agent_settings.json",
            "source": "https://docs.openhands.dev/openhands/usage/cli/ide/overview"
          }
        ],
        "source": "https://docs.openhands.dev/openhands/usage/cli/ide/overview"
      },
      {
        "id": "device_login",
        "label": "OpenHands Cloud sign-in",
        "fields": [],
        "source": "https://github.com/OpenHands/OpenHands-CLI",
        "interactiveLogin": true,
        "instructions": "Start the first task, open the displayed sign-in URL, and enter the one-time device code. OpenHands synchronizes account settings after sign-in."
      }
    ],
    "files": [
      {
        "path": ".openhands/agent_settings.json",
        "format": "json",
        "required": false,
        "source": "https://docs.openhands.dev/openhands/usage/cli/ide/overview"
      }
    ],
    "notes": [],
    "sources": [
      "https://docs.openhands.dev/openhands/usage/cli/ide/overview",
      "https://github.com/OpenHands/OpenHands-CLI"
    ]
  }
};
