/**
 * Who makes each thing an agent can use: one entry per provider, found by any key the platform already uses for it —
 * a capability's `vendorId`, a gateway endpoint's `provider`, a connector app slug or a chat platform.
 *
 * `logo` is a path in the consumer app's public folder, the provider's own mark as checked into the repository, or
 * null when the repository holds no official mark for it yet (a reader shows the provider's initial instead).
 * `logoSource` is where that file was taken from when it was recorded; null for marks that predate the registry.
 */
export type Provider = {
  id: string;
  name: string;
  domain: string | null;
  logo: string | null;
  logoSource: string | null;
};

const entry = (id: string, name: string, domain: string | null, logo: string | null, logoSource: string | null = null): Provider => ({ id, name, domain, logo, logoSource });

/** Every provider the platform names, by id. */
export const PROVIDERS: Readonly<Record<string, Provider>> = Object.fromEntries([
  entry("agentsky", "AgentSky", "agentsky.dev", "/agentsky-mark.svg"),
  entry("openai", "OpenAI", "openai.com", "/icons/openai-mark.svg"),
  entry("anthropic", "Anthropic", "anthropic.com", "/icons/anthropic.svg"),
  entry("google", "Google", "google.com", "/connector-logos/google.webp"),
  entry("google-maps", "Google Maps", "maps.google.com", "/icons/google-maps.ico"),
  entry("googledns", "Google Public DNS", "dns.google", "/connector-logos/google.webp"),
  entry("microsoft", "Microsoft", "microsoft.com", "/connector-logos/microsoft_teams.webp"),
  entry("apple", "Apple", "apple.com", "/capability-logos/imessage.png"),
  entry("github", "GitHub", "github.com", "/icons/github.svg"),
  entry("slack", "Slack", "slack.com", "/capability-logos/slack.png"),
  entry("notion", "Notion", "notion.so", "/icons/notion.svg"),
  entry("linear", "Linear", "linear.app", "/capability-logos/linear.svg"),
  entry("discord", "Discord", "discord.com", "/capability-logos/discord.png"),
  entry("telegram", "Telegram", "telegram.org", "/capability-logos/telegram.svg"),
  entry("whatsapp", "WhatsApp", "whatsapp.com", "/capability-logos/whatsapp.svg"),
  entry("lark", "Lark", "larksuite.com", "/capability-logos/lark.svg"),
  entry("x", "X", "x.com", "/icons/social-x.svg"),
  entry("line", "LINE", "line.me", "/icons/line.png", "https://line.me/static/img/apple-touch-icon-180x180.png"),
  entry("buzz", "Buzz", null, null),
  entry("docusign", "Docusign", "docusign.com", "/icons/docusign.png", "https://api.agentsky.dev/v1/connectors/apps/docusign/logo"),
  entry("dataforseo", "DataForSEO", "dataforseo.com", "/icons/dataforseo.ico"),
  entry("exa", "Exa", "exa.ai", "/icons/exa.ico"),
  entry("tinyfish", "TinyFish", "tinyfish.ai", "/icons/tinyfish.svg"),
  entry("voyage", "Voyage AI", "voyageai.com", "/icons/voyage.svg"),
  entry("mistral", "Mistral AI", "mistral.ai", "/harnesses/mistral-official.svg"),
  entry("bytedance", "ByteDance", "bytedance.com", "/icons/seedance.ico"),
  entry("alibaba", "Alibaba Cloud", "alibabacloud.com", "/icons/alibaba-cloud.png", "https://img.alicdn.com/imgextra/i3/O1CN01MFtVzX1U9b7T38r3V_!!6000000002475-2-tps-200-200.png"),
  entry("wan", "Wan", "wan.video", "/icons/wan.png"),
  entry("qwen", "Qwen", "qwen.ai", "/harnesses/qwen-official.png"),
  entry("happyhorse", "HappyHorse", null, "/icons/happyhorse.png"),
  entry("minimax", "MiniMax", "minimax.io", "/icons/minimax.ico"),
  entry("fish-audio", "Fish Audio", "fish.audio", "/icons/fish-audio.ico"),
  entry("elevenlabs", "ElevenLabs", "elevenlabs.io", "/icons/elevenlabs.svg"),
  entry("meta", "Meta", "meta.com", "/harnesses/meta-official.png"),
  entry("zai", "Z.ai", "z.ai", "/harnesses/glm-acp-agent.svg"),
  entry("deepseek", "DeepSeek", "deepseek.com", "/icons/deepseek-color.png"),
  entry("moonshot", "Moonshot AI", "moonshot.ai", "/harnesses/kimi-official.png"),
  entry("nous-research", "Nous Research", "nousresearch.com", "/harnesses/hermes.svg"),
  entry("rembg", "rembg", "github.com/danielgatis/rembg", "/icons/rembg.png"),
  entry("agentmail", "AgentMail", "agentmail.to", "/icons/agentmail.png"),
  entry("typesafe", "TypeSafe AI", null, "/icons/typesafe.svg"),
  entry("blockrun", "BlockRun", null, "/icons/blockrun.png"),
  entry("nhtsa", "NHTSA", "nhtsa.gov", "/icons/nhtsa.svg"),
  entry("sec", "SEC", "sec.gov", "/icons/sec.png"),
  entry("openmeteo", "Open-Meteo", "open-meteo.com", "/icons/open-meteo.png"),
  entry("frankfurter", "Frankfurter", "frankfurter.dev", "/icons/frankfurter.svg"),
  entry("openlibrary", "Open Library", "openlibrary.org", "/icons/openlibrary.png"),
  entry("qrserver", "goQR", "goqr.me", "/icons/qrserver.ico"),
  entry("dictionary", "Free Dictionary", "dictionaryapi.dev", "/icons/free-dictionary.png", "https://dictionaryapi.dev/favicon.ico"),
  entry("logo", "Logo.dev", "logo.dev", "/icons/logo-dev.svg", "https://www.logo.dev/favicon.svg"),
  entry("recall", "Recall.ai", "recall.ai", "/icons/recall.png", "https://cdn.prod.website-files.com/620d732b1f1f7b244ac89f0e/620d732c1f1f7ba1edc89f35_Favicon%20256.png"),
  entry("social-boost", "Social Boost", null, null),
].map((provider) => [provider.id, provider]));

const ALIASES: Readonly<Record<string, string>> = {
  fish_audio: "fish-audio",
  googlemap: "google-maps",
  google_maps: "google-maps",
  seedance: "bytedance",
  glm: "zai",
  slack_v2: "slack",
  gmail: "google",
  gchat: "google",
  google_calendar: "google",
  google_drive: "google",
  google_sheets: "google",
  google_docs: "google",
  teams: "microsoft",
  microsoft_teams: "microsoft",
  imessage: "apple",
  anthropics: "anthropic",
  email: "agentsky",
  mac: "agentsky",
};

/** The provider a platform key names (`vendorId`, gateway `provider`, app slug, chat platform), or null when none is recorded. */
export function providerFor(key: string | null | undefined): Provider | null {
  if (!key) return null;
  const normal = key.trim().toLowerCase();
  return PROVIDERS[normal] ?? PROVIDERS[ALIASES[normal] ?? ""] ?? PROVIDERS[normal.replace(/_/g, "-")] ?? null;
}
