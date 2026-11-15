// TS mirror of the agent spec model.
//
// SOURCE OF TRUTH: `py/` `agent.core.llm` owns the
// real agent-type / LLM compatibility matrix; the Pydantic models in
// `agent.core.spec` own the canonical schema. This file is a
// hand-mirrored copy so the create UIs (multi-step wizard, chat-based create)
// can validate at authoring time without a `py/` round-trip. Keep it in
// lock-step with `py/`; never let it drift.
//
// Both create UIs build a *partial* of this (a draft); a complete, valid value is
// only required at publish. The spec references secret KEYS and data
// SOURCES — it never carries secret VALUES or ingested data.

import { z } from "zod";
import { ACP_AGENTS, ACP_AGENT_TYPES } from "./acp-catalog";
import { ACP_PLATFORM_MODELS } from "./acp-platform";
import { CATALOG_MODELS, type CatalogModel } from "./catalog-models";
import { filtersMcpTools, harnessOffers, takesMcpServers } from "./harness-capabilities";
import { HARNESS_AGENT_TYPES } from "./preinstalled-plugins";
export * from "./model-registry";
export * from "./acp-catalog";
export * from "./acp-platform";
export * from "./acp-setup";
export * from "./acp-availability";
export * from "./vendor-accounts";
export * from "./providers";

export * from "./browser";
export * from "./catalog-models";
export * from "./clone";
export * from "./delegation-tools";
export * from "./github-session-access";
export * from "./events";
export * from "./harness-versions";
export * from "./harness-model-releases";
export * from "./message";
export * from "./reasoning-efforts";
export * from "./resources";
export * from "./orchestration";
export { AGENTSKY_BUILD_SKILL } from "./build-skill";
export * from "./help-skill";
export * from "./workspace-context";
export * from "./agent-browser-skill";
export * from "./browser-login-takeover-skill";
export * from "./meeting-recording-skill";
export * from "./usage";
export * from "./subscription-limits";

// ---------------------------------------------------------------------------
// Enums (mirror of the canonical `py/` model). Values match the Prisma enums + the
// canonical lower-case JSON form the runtime consumes.
// ---------------------------------------------------------------------------

/** Agent runtime type. Lower-case JSON form. */
export const NATIVE_AGENT_TYPES = [
  "hermes",
  "claude_code",
  "codex",
  "openclaw",
  "pi",
  "dsh",
  "kimi_code",
  "opencode",
  "jev",
] as const;
export type NativeAgentType = (typeof NATIVE_AGENT_TYPES)[number];

/** Native harnesses that can start a general task without a prepared browser. */
export const GENERAL_PURPOSE_NATIVE_AGENT_TYPES = NATIVE_AGENT_TYPES.filter((type) => type !== "jev");

/** Workspace-defined harness type. Not an ACP catalog identity. */
export const WORKSPACE_AGENT_TYPES = ["workspace_acp"] as const;
export type WorkspaceAgentType = (typeof WORKSPACE_AGENT_TYPES)[number];

export const AGENT_TYPES = [...NATIVE_AGENT_TYPES, ...ACP_AGENT_TYPES, ...WORKSPACE_AGENT_TYPES] as const;
export type AgentType = (typeof AGENT_TYPES)[number];

/** Whether an identity uses one of the existing native integrations. */
export function isNativeAgentType(value: string): value is NativeAgentType {
  return (NATIVE_AGENT_TYPES as readonly string[]).includes(value);
}

/** Whether an identity is a workspace-defined harness. */
export function isWorkspaceAgentType(value: string): value is WorkspaceAgentType {
  return (WORKSPACE_AGENT_TYPES as readonly string[]).includes(value);
}

/** Union of all selectable models. Per-type allow-lists below. */
export const LLMS = [
  "harness-default",
  "typesafe/jev-1.13",
  "claude-fable-5-1",
  "claude-fable-5",
  "claude-opus-5-5",
  "claude-opus-5",
  "claude-sonnet-5-5",
  "claude-sonnet-5",
  "claude-haiku-5-5",
  "claude-haiku-4-5",
  "claude-opus-4-8",
  "claude-sonnet-4-6",
  "gpt-6.1-sol",
  "gpt-6-sol",
  "gpt-6-luna",
  "gpt-5.6-sol",
  "gpt-5.6-luna",
  "gpt-5.6-terra",
  "gpt-6-astra",
  "gpt-5.5",
  "deepseek-v4-pro",
  "deepseek-flash",
  "deepseek-v4-flash",
  "gemini-4-argon",
  "gemini-3.5-flash-lite",
  "gemini-3.8-flash",
  "gemini-3.5-flash",
  "glm-5.3",
  "glm-5.3-flash",
  "kimi-k3.1-pro",
  "kimi-k3",
  "kimi-k2.7-code",
  "grok-4.6",
  "grok-4.7",
  "muse-spark-1.1",
  "muse-wonder-1.0",
  "muse-spark-1.3",
  "muse-spark-1.2",
  "minimax-m3",
  "minimax-m3.1-flash",
] as const;
export type Llm = (typeof LLMS)[number];

export type SecretScope = "creator" | "user";
export type CustomDataKind = "spreadsheet" | "doc" | "private_api" | "other";
export const LEGACY_CAPABILITY_IDS = [
  "embedding.openai",
  "embedding.voyage",
  "rerank.voyage",
  "ocr.mistral",

  "exa.search",
  "exa.contents",
  "tinyfish.fetch",
  "tinyfish.browser",
  "tinyfish.agent",
  "dataforseo.serp",
  "dataforseo.ai-keywords",
  "dataforseo.llm-responses",
  "dataforseo.app-info",
  "dataforseo.app-search",
  "dataforseo.backlinks",
  "dataforseo.business-reviews",
  "dataforseo.business-pinterest",
  "dataforseo.content-analysis",
  "dataforseo.technologies",
  "dataforseo.keyword-data",
  "dataforseo.labs",
  "dataforseo.amazon",
  "dataforseo.onpage",
  "gptimage.generate",
  "rembg.remove-background",
  "seedance.generate",
  "mm.i2v",
  "wan.t2v",
  "wan.i2v",
  "happyhorse.t2v",
  "minimax.h3",
  "fish-audio.transcribe",
  // Environment-scoped free capabilities (no vendor adapter; enforced at their own route).
  "code-review",
] as const;
export type LegacyCapabilityId = (typeof LEGACY_CAPABILITY_IDS)[number];

export const GATEWAY_CAPABILITY_IDS = [
  "exa.answer",
  "googlemap.geocode",
  "googlemap.places",
  "agentmail.list-inboxes",
  "tinyfish.search",
  "tinyfish.profile-list",
  "meta.transcribe",
  "minimax.tts",
  "elevenlabs.sound",
  "elevenlabs.tts",
  "elevenlabs.music",
  "zai.transcribe",
  "openai.transcribe",
  "fish-audio.tts",
  "google.image",
  "openai.image-2.5",
  "wan.image",
  "logo.lookup",
  "openmeteo.weather",
  "frankfurter.fx",
  "dictionary.define",
  "openlibrary.search",
  "googledns.resolve",
  "qrserver.create",
  "recall.meeting-record",
] as const;
export type GatewayCapabilityId = (typeof GATEWAY_CAPABILITY_IDS)[number];

/**
 * Capability IDs that have been permanently retired from the run plane.
 * Kept here so persisted AgentSpecs that carry these IDs still parse and
 * pass Zod validation; they are never offered in the Composer and no
 * endpoint or permission mapping services them.
 */
export const RETIRED_CAPABILITY_IDS = [
  "social-boost.catalog",
] as const;
export type RetiredCapabilityId = (typeof RETIRED_CAPABILITY_IDS)[number];

export const CAPABILITY_IDS = [...LEGACY_CAPABILITY_IDS, ...GATEWAY_CAPABILITY_IDS, ...RETIRED_CAPABILITY_IDS] as const;
export type CapabilityId = (typeof CAPABILITY_IDS)[number];

/** Platform-managed capabilities that the operator grants on behalf of the
 *  platform. These IDs are intentionally excluded from CAPABILITY_IDS so they
 *  never appear in billing-based Tool Directories, public capability schemas,
 *  or agent creation/PATCH input validation. A public PATCH that submits user
 *  capability IDs cannot add or remove these; the platform manages them
 *  separately through privileged internal routes. */
export const PLATFORM_CAPABILITY_IDS = ["platform.orchestration"] as const;
export type PlatformCapabilityId = (typeof PLATFORM_CAPABILITY_IDS)[number];

export const CAPABILITY_META: Record<
  CapabilityId,
  {
    label: string;
    description: string;
    vendorId: string;
    vendorLabel: string;
    functionName: string;
  }
> = {
  "embedding.openai": {
    label: "Create embeddings",
    description: "Create text embeddings with OpenAI.",
    vendorId: "openai",
    vendorLabel: "OpenAI",
    functionName: "embedding.create",
  },
  "embedding.voyage": {
    label: "Create embeddings",
    description: "Create text embeddings with Voyage AI.",
    vendorId: "voyage",
    vendorLabel: "Voyage AI",
    functionName: "embedding.create",
  },
  "rerank.voyage": {
    label: "Rerank documents",
    description: "Rerank search results with Voyage AI.",
    vendorId: "voyage",
    vendorLabel: "Voyage AI",
    functionName: "rerank",
  },
  "ocr.mistral": {
    label: "OCR document",
    description: "Extract text and structure from a document.",
    vendorId: "mistral",
    vendorLabel: "Mistral",
    functionName: "ocr.parse",
  },
  "exa.search": {
    label: "Search web",
    description: "Search public web pages.",
    vendorId: "tinyfish",
    vendorLabel: "TinyFish",
    functionName: "web.search",
  },
  "exa.contents": {
    label: "Fetch web page",
    description: "Fetch content for a known public URL.",
    vendorId: "exa",
    vendorLabel: "Exa",
    functionName: "web.fetch",
  },
  "tinyfish.fetch": {
    label: "Fetch JS-heavy page",
    description: "Fetch a public URL with a browser-backed fallback.",
    vendorId: "tinyfish",
    vendorLabel: "TinyFish",
    functionName: "web.fetch",
  },
  "tinyfish.browser": {
    label: "Browser session",
    description: "Run an explicit browser session for a public page.",
    vendorId: "tinyfish",
    vendorLabel: "TinyFish",
    functionName: "web.browser",
  },
  "tinyfish.agent": {
    label: "Browser automation",
    description: "Execute a bounded browser goal and return its structured result.",
    vendorId: "tinyfish",
    vendorLabel: "TinyFish",
    functionName: "web.automate",
  },
  "dataforseo.serp": {
    label: "Search SERP",
    description: "Fetch SEO/SERP data.",
    vendorId: "dataforseo",
    vendorLabel: "DataForSEO",
    functionName: "serp.search",
  },
  "dataforseo.ai-keywords": {
    label: "AI keyword data",
    description: "Unavailable until the supplier pricing contract is verified.",
    vendorId: "dataforseo",
    vendorLabel: "DataForSEO",
    functionName: "dataforseo.ai_keywords",
  },
  "dataforseo.llm-responses": {
    label: "LLM response data",
    description: "Unavailable until the supplier pricing contract is verified.",
    vendorId: "dataforseo",
    vendorLabel: "DataForSEO",
    functionName: "dataforseo.llm_responses",
  },
  "dataforseo.app-info": {
    label: "App information",
    description: "Unavailable until the supplier pricing contract is verified.",
    vendorId: "dataforseo",
    vendorLabel: "DataForSEO",
    functionName: "dataforseo.app_info",
  },
  "dataforseo.app-search": {
    label: "App search",
    description: "Unavailable until the supplier pricing contract is verified.",
    vendorId: "dataforseo",
    vendorLabel: "DataForSEO",
    functionName: "dataforseo.app_search",
  },
  "dataforseo.backlinks": {
    label: "Backlink analytics",
    description: "Unavailable until the supplier pricing contract is verified.",
    vendorId: "dataforseo",
    vendorLabel: "DataForSEO",
    functionName: "dataforseo.backlinks",
  },
  "dataforseo.business-reviews": {
    label: "Business reviews",
    description: "Unavailable until the supplier pricing contract is verified.",
    vendorId: "dataforseo",
    vendorLabel: "DataForSEO",
    functionName: "dataforseo.business_reviews",
  },
  "dataforseo.business-pinterest": {
    label: "Pinterest business data",
    description: "Unavailable until the supplier pricing contract is verified.",
    vendorId: "dataforseo",
    vendorLabel: "DataForSEO",
    functionName: "dataforseo.business_pinterest",
  },
  "dataforseo.content-analysis": {
    label: "Content analysis",
    description: "Unavailable until the supplier pricing contract is verified.",
    vendorId: "dataforseo",
    vendorLabel: "DataForSEO",
    functionName: "dataforseo.content_analysis",
  },
  "dataforseo.technologies": {
    label: "Technology analytics",
    description: "Unavailable until the supplier pricing contract is verified.",
    vendorId: "dataforseo",
    vendorLabel: "DataForSEO",
    functionName: "dataforseo.technologies",
  },
  "dataforseo.keyword-data": {
    label: "Keyword data",
    description: "Unavailable until the supplier pricing contract is verified.",
    vendorId: "dataforseo",
    vendorLabel: "DataForSEO",
    functionName: "dataforseo.keyword_data",
  },
  "dataforseo.labs": {
    label: "SEO Labs",
    description: "Unavailable until the supplier pricing contract is verified.",
    vendorId: "dataforseo",
    vendorLabel: "DataForSEO",
    functionName: "dataforseo.labs",
  },
  "dataforseo.amazon": {
    label: "Amazon marketplace data",
    description: "Unavailable until the supplier pricing contract is verified.",
    vendorId: "dataforseo",
    vendorLabel: "DataForSEO",
    functionName: "dataforseo.amazon",
  },
  "dataforseo.onpage": {
    label: "On-page analysis",
    description: "Unavailable until the supplier pricing contract is verified.",
    vendorId: "dataforseo",
    vendorLabel: "DataForSEO",
    functionName: "dataforseo.onpage",
  },
  "gptimage.generate": {
    label: "Generate image",
    description: "Generate an image from a text prompt.",
    vendorId: "openai",
    vendorLabel: "OpenAI",
    functionName: "image.generate",
  },
  "rembg.remove-background": {
    label: "Remove image background",
    description: "Remove an image background.",
    vendorId: "rembg",
    vendorLabel: "rembg",
    functionName: "image.remove_background",
  },
  "seedance.generate": {
    label: "Generate video",
    description: "Generate a video from a text prompt.",
    vendorId: "bytedance",
    vendorLabel: "ByteDance",
    functionName: "video.generate",
  },
  "wan.t2v": {
    label: "Generate video with Wan",
    description: "Generate a Wan 2.7 video from text.",
    vendorId: "alibaba",
    vendorLabel: "Alibaba",
    functionName: "video.generate",
  },
  "wan.i2v": {
    label: "Animate with Wan",
    description: "Generate or extend a Wan 2.7 video from frames or a clip.",
    vendorId: "alibaba",
    vendorLabel: "Alibaba",
    functionName: "video.from_image",
  },
  "happyhorse.t2v": {
    label: "Generate video with HappyHorse",
    description: "Generate a HappyHorse 1.1 video from text.",
    vendorId: "alibaba",
    vendorLabel: "Alibaba",
    functionName: "video.generate",
  },
  "minimax.h3": {
    label: "Generate video with H3",
    description: "Generate a MiniMax H3 video.",
    vendorId: "minimax",
    vendorLabel: "MiniMax",
    functionName: "video.generate",
  },
  "mm.i2v": {
    label: "Image to video",
    description: "Generate a video from an image.",
    vendorId: "alibaba",
    vendorLabel: "Alibaba",
    functionName: "video.from_image",
  },
  "fish-audio.transcribe": {
    label: "Transcribe voice",
    description: "Transcribe audio or video with Fish Audio.",
    vendorId: "fish-audio",
    vendorLabel: "Fish Audio",
    functionName: "voice.transcribe",
  },
  "exa.answer": {
    label: "Answer with web sources",
    description: "Answer questions using public web sources.",
    vendorId: "exa",
    vendorLabel: "Exa",
    functionName: "web.answer",
  },
  "googlemap.geocode": {
    label: "Geocode addresses",
    description: "Look up geographic coordinates for addresses.",
    vendorId: "googlemap",
    vendorLabel: "Google Maps",
    functionName: "maps.geocode",
  },
  "googlemap.places": {
    label: "Search places",
    description: "Find places and retrieve place details.",
    vendorId: "googlemap",
    vendorLabel: "Google Maps",
    functionName: "maps.places",
  },
  "agentmail.list-inboxes": {
    label: "List mail inboxes",
    description: "List mail inboxes; unavailable pending account isolation verification.",
    vendorId: "agentmail",
    vendorLabel: "AgentMail",
    functionName: "mail.list_inboxes",
  },
  "social-boost.catalog": {
    label: "Browse social services",
    description: "Browse the social promotion service catalog.",
    vendorId: "social-boost",
    vendorLabel: "Social Boost",
    functionName: "social.catalog",
  },
  "tinyfish.search": {
    label: "Search with TinyFish",
    description: "Search public web content with TinyFish.",
    vendorId: "tinyfish",
    vendorLabel: "TinyFish",
    functionName: "web.search",
  },
  "tinyfish.profile-list": {
    label: "List browser profiles",
    description: "List browser profiles; unavailable pending account isolation verification.",
    vendorId: "tinyfish",
    vendorLabel: "TinyFish",
    functionName: "browser.list_profiles",
  },
  "meta.transcribe": {
    label: "Transcribe with Muse",
    description: "Transcribe audio with Meta Muse.",
    vendorId: "meta",
    vendorLabel: "Meta",
    functionName: "voice.transcribe",
  },
  "minimax.tts": {
    label: "MiniMax speech",
    description: "Generate speech from text with MiniMax.",
    vendorId: "minimax",
    vendorLabel: "MiniMax",
    functionName: "voice.generate",
  },
  "elevenlabs.sound": {
    label: "Generate sound effects",
    description: "Generate sound effects with ElevenLabs.",
    vendorId: "elevenlabs",
    vendorLabel: "ElevenLabs",
    functionName: "sound.generate",
  },
  "elevenlabs.tts": {
    label: "ElevenLabs speech",
    description: "Generate speech from text with ElevenLabs.",
    vendorId: "elevenlabs",
    vendorLabel: "ElevenLabs",
    functionName: "voice.generate",
  },
  "elevenlabs.music": {
    label: "Generate music",
    description: "Compose music from a written description with ElevenLabs.",
    vendorId: "elevenlabs",
    vendorLabel: "ElevenLabs",
    functionName: "music.generate",
  },
  "zai.transcribe": {
    label: "Transcribe with GLM",
    description: "Transcribe audio with Z.ai GLM.",
    vendorId: "zai",
    vendorLabel: "Z.ai",
    functionName: "voice.transcribe",
  },
  "openai.transcribe": {
    label: "Transcribe with Whisper",
    description: "Transcribe audio with OpenAI Whisper.",
    vendorId: "openai",
    vendorLabel: "OpenAI",
    functionName: "voice.transcribe",
  },
  "fish-audio.tts": {
    label: "Fish Audio speech",
    description: "Generate speech from text with Fish Audio.",
    vendorId: "fish-audio",
    vendorLabel: "Fish Audio",
    functionName: "voice.generate",
  },
  "google.image": {
    label: "Gemini images",
    description: "Generate images with Google Gemini.",
    vendorId: "google",
    vendorLabel: "Google",
    functionName: "image.generate",
  },
  "openai.image-2.5": {
    label: "GPT Image 2.5",
    description: "Generate and edit images with OpenAI GPT Image 2.5.",
    vendorId: "openai",
    vendorLabel: "OpenAI",
    functionName: "image.generate",
  },
  "wan.image": {
    label: "Wan images",
    description: "Generate images with Wan.",
    vendorId: "alibaba",
    vendorLabel: "Alibaba",
    functionName: "image.generate",
  },
  "logo.lookup": {
    label: "Brand logos",
    description: "Fetch company and cryptocurrency logo images.",
    vendorId: "logo",
    vendorLabel: "Logo",
    functionName: "logo.fetch",
  },
  "openmeteo.weather": {
    label: "Weather and air quality",
    description: "Read forecasts, air quality and place coordinates.",
    vendorId: "openmeteo",
    vendorLabel: "Open-Meteo",
    functionName: "weather.read",
  },
  "frankfurter.fx": {
    label: "Exchange rates",
    description: "Read current and historical currency exchange rates.",
    vendorId: "frankfurter",
    vendorLabel: "Frankfurter",
    functionName: "fx.rates",
  },
  "dictionary.define": {
    label: "Define words",
    description: "Look up English word definitions.",
    vendorId: "dictionary",
    vendorLabel: "Free Dictionary",
    functionName: "dictionary.define",
  },
  "openlibrary.search": {
    label: "Search books",
    description: "Search books by title, author or ISBN.",
    vendorId: "openlibrary",
    vendorLabel: "Open Library",
    functionName: "books.search",
  },
  "googledns.resolve": {
    label: "Resolve DNS records",
    description: "Look up public DNS records for a domain.",
    vendorId: "googledns",
    vendorLabel: "Google Public DNS",
    functionName: "dns.resolve",
  },
  "qrserver.create": {
    label: "Create QR codes",
    description: "Encode text or a URL as a QR code image.",
    vendorId: "qrserver",
    vendorLabel: "goQR",
    functionName: "qr.create",
  },
  "recall.meeting-record": {
    label: "Record meetings",
    description: "Send a recorder to a meeting, follow it, and end it early. Booking is free; recorded time is billed.",
    vendorId: "recall",
    vendorLabel: "Recall",
    functionName: "meeting.record",
  },
  "code-review": {
    label: "Code Review",
    description: "Read GitHub pull requests and show them in the Code Review panel.",
    vendorId: "github",
    vendorLabel: "GitHub",
    functionName: "code.review",
  },
};

// ---------------------------------------------------------------------------
// Agent-type / LLM compatibility matrix (MIRROR — `py/` agent.core.llm is the source of truth)
//
//   Hermes      = every model reachable over a plain API wire, Claude included
//                 (socheap's Anthropic plane admits generic clients since the
//                 2026-08-24 key rotation; Claude rows verified per harness in
//                 local docker that day)
//   claude_code = Claude natively (Opus 5.5 verified with Claude Code 2.1.263
//                 on socheap 2026-09-27, Fable 5.1 on the same CLI 2026-09-06)
//                 and MiniMax on its own Anthropic plane; every other family
//                 through the in-pod protocol router (claude-code-router) on
//                 its native wire, since vendors' Anthropic planes reject the
//                 client (Moonshot, pulled 2026-08-03; xAI's 400s in-thread
//                 system-role turns, 2026-08-21). Verified with the real CLI
//                 through the router 2026-10-20: GPT (with the gateway's
//                 socheap replay), DeepSeek, Kimi, GLM, Grok, Gemini (with the
//                 gateway's signature repair) and Muse
//   codex       = GPT + DeepSeek natively (GPT-6 Sol and Luna verified with
//                 Codex 0.154.0 in local docker 2026-09-27, GPT-6 Astra with
//                 Codex 0.153.4 2026-09-06; the CLI dropped wire_api=chat,
//                 openai/codex#7782; socheap serves GPT on the Responses wire
//                 and DeepSeek shipped its own Responses endpoint, verified
//                 with the real CLI 2026-08-24) + Claude/Kimi/GLM/Grok through
//                 the in-pod protocol router (claude-code-router; verified
//                 with the real CLI 2026-10-06; Gemini — whose tool follow-ups
//                 now carry the gateway's thought-signature repair — Muse and
//                 Claude 5.5 2026-10-20) + MiniMax on its own Responses plane
//   openclaw    = same reachable set as hermes
//   dsh         = DeepSeek + Kimi + GLM + Grok on the original adapter
//                 (verified live 2026-08-14, Grok 2026-08-21); every other
//                 family on the 0.1.5 pi-ai plugin route over its own wire
//                 (Claude on Anthropic Messages), bound to that release
//
// First entry is the default: DeepSeek for hermes, GPT for openclaw — the
// historical default of each harness. Superseded ids (SUPERSEDED_LLMS) sit
// last: still executable for persisted specs, never offered to new ones.
// The 2026-09-06 additions (GPT-6 Astra, Gemini 3.8 Flash, GLM-5.3-Flash,
// Kimi K2.7 Code, Claude Fable 5.1) were verified live in local docker that
// day on every harness that lists them. opencode's tool follow-up 400s on
// Google's compat plane (thought_signature), so Gemini 3.8 Flash is off it.
// pi carries it since 2026-10-06: the model gateway mirrors Gemini's tool-call
// signatures into the reasoning_details pi round-trips, and back; the gateway
// also sends Google's validator-skip value for a tool call that comes back
// unsigned, which put Gemini back on opencode, kimi_code and dsh 2026-10-20.
// The 2026-10-20 additions fill every native harness's gap a route reaches:
// Claude 5.5, Grok 4.7, Muse and MiniMax where they were missing, each bound
// to the harness's current release (HARNESS_MODEL_ADDITIONS), whose image
// carries the routes.
// The 2026-09-27 additions: Claude Opus 5.5 on every Claude harness (the new
// claude_code default) and GPT-6 Sol/Luna on codex (Sol the new default) and
// hermes only. The GPT-5.6 tiers and Opus 5 stay selectable; nothing was
// superseded that day. GPT-6 was absent from openclaw, pi, kimi_code and
// opencode because socheap's chat-completions wire answered every
// tool-bearing GPT turn with an empty message and no tool call that day —
// the existing GPT-5.6 Sol rows on those harnesses failed the same probe.
// The 2026-09-30 addition: GPT-6.1 Sol on codex (the new default) and hermes,
// verified in local docker that day on the current Codex 0.154.0 pin. It
// stayed off the four chat-wire harnesses for the 2026-09-27 reason, and
// GPT-6 Sol stays selectable. Those four left that group on 2026-10-06:
// they speak socheap's Responses wire for every GPT model, and the model
// gateway asks socheap for their tool-bearing requests whole and replays the
// answer as a stream, because that wire's own stream drops tool-bearing
// output. GPT-6.1 Sol, GPT-6 Sol and GPT-6 Luna were verified on each of
// them through that path the same day. hermes keeps the chat wire.
// ---------------------------------------------------------------------------

export const allowedLlms: Record<AgentType, Llm[]> = {
  jev: ["typesafe/jev-1.13"],
  agoragentic_acp: ["harness-default"],
  amp_acp: ["harness-default"],
  auggie: ["harness-default"],
  autohand: ["harness-default"],
  cline: [...ACP_PLATFORM_MODELS.cline, "harness-default"],
  codebuddy_code: ["harness-default"],
  cortex_code: ["harness-default"],
  corust_agent: ["harness-default"],
  crow_cli: [...ACP_PLATFORM_MODELS.crow_cli, "harness-default"],
  cursor: ["harness-default", "kimi-k2.7-code"],
  deepagents: [...ACP_PLATFORM_MODELS.deepagents, "harness-default"],
  devin: ["harness-default"],
  dimcode: ["harness-default"],
  dirac: ["harness-default"],
  factory_droid: ["harness-default"],
  fast_agent: [...ACP_PLATFORM_MODELS.fast_agent, "harness-default"],
  gemini: ["harness-default"],
  github_copilot_cli: ["harness-default"],
  glm_acp_agent: ["harness-default"],
  antigravity_acp: ["harness-default"],
  goose: [...ACP_PLATFORM_MODELS.goose, "harness-default"],
  grok_build: [...ACP_PLATFORM_MODELS.grok_build, "harness-default"],
  harn: ["harness-default"],
  junie: ["harness-default"],
  kilo: [...ACP_PLATFORM_MODELS.kilo, "harness-default"],
  kimchi: ["harness-default"],
  minimax_code: [...ACP_PLATFORM_MODELS.minimax_code, "harness-default"],
  minion_code: [...ACP_PLATFORM_MODELS.minion_code, "harness-default"],
  mistral_vibe: [...ACP_PLATFORM_MODELS.mistral_vibe, "harness-default"],
  nova: ["harness-default"],
  poolside: ["harness-default"],
  qoder: ["harness-default"],
  qwen_code: [...ACP_PLATFORM_MODELS.qwen_code, "harness-default"],
  sigit: [...ACP_PLATFORM_MODELS.sigit, "harness-default"],
  stakpak: [...ACP_PLATFORM_MODELS.stakpak, "harness-default"],
  vtcode: [...ACP_PLATFORM_MODELS.vtcode, "harness-default"],
  code_assistant: [...ACP_PLATFORM_MODELS.code_assistant, "harness-default"],
  docker_cagent: [...ACP_PLATFORM_MODELS.docker_cagent, "harness-default"],
  kiro: ["harness-default"],
  muse_code: [...ACP_PLATFORM_MODELS.muse_code, "harness-default"],
  openhands: [...ACP_PLATFORM_MODELS.openhands, "harness-default"],

  hermes: [
    "deepseek-v4-pro",
    "deepseek-flash",
    "gpt-6.1-sol",
    "gpt-6-sol",
    "gpt-6-luna",
    "gpt-5.6-sol",
    "gpt-5.6-terra",
    "gpt-5.6-luna",
    "gpt-6-astra",
    "gemini-4-argon",
    "gemini-3.5-flash-lite",
    "gemini-3.8-flash",
    "glm-5.3",
    "glm-5.3-flash",
    "kimi-k3.1-pro",
    "kimi-k3",
    "kimi-k2.7-code",
    "grok-4.7",
    "grok-4.6",
    "claude-opus-5-5",
    "claude-opus-5",
    "claude-fable-5-1",
    "claude-sonnet-5-5",
    "claude-sonnet-5",
    "claude-haiku-5-5",
    "claude-haiku-4-5",
    "muse-spark-1.3",
    "muse-spark-1.2",
    "muse-spark-1.1",
    "muse-wonder-1.0",
    "minimax-m3",
    "minimax-m3.1-flash",
    "gpt-5.5",
    "gemini-3.5-flash",
    "claude-fable-5",
    "deepseek-v4-flash",
  ],
  claude_code: [
    "claude-opus-5-5",
    "claude-opus-5",
    "claude-fable-5-1",
    "claude-sonnet-5-5",
    "claude-sonnet-5",
    "claude-haiku-5-5",
    "claude-haiku-4-5",
    "gpt-6.1-sol",
    "gpt-6-sol",
    "gpt-6-luna",
    "gpt-5.6-sol",
    "gpt-5.6-terra",
    "gpt-5.6-luna",
    "gpt-6-astra",
    "deepseek-v4-pro",
    "deepseek-flash",
    "kimi-k3.1-pro",
    "kimi-k3",
    "kimi-k2.7-code",
    "glm-5.3",
    "glm-5.3-flash",
    "grok-4.7",
    "grok-4.6",
    "gemini-4-argon",
    "gemini-3.8-flash",
    "gemini-3.5-flash-lite",
    "muse-spark-1.3",
    "muse-spark-1.2",
    "muse-spark-1.1",
    "muse-wonder-1.0",
    "minimax-m3",
    "minimax-m3.1-flash",
    "claude-sonnet-4-6",
    "claude-opus-4-8",
    "claude-fable-5",
  ],
  codex: [
    "gpt-6.1-sol",
    "gpt-6-sol",
    "gpt-6-luna",
    "gpt-5.6-sol",
    "gpt-5.6-terra",
    "gpt-5.6-luna",
    "gpt-6-astra",
    "deepseek-v4-pro",
    "deepseek-flash",
    "claude-opus-5-5",
    "claude-opus-5",
    "claude-fable-5-1",
    "claude-sonnet-5",
    "claude-haiku-4-5",
    "kimi-k3.1-pro",
    "kimi-k3",
    "kimi-k2.7-code",
    "glm-5.3",
    "glm-5.3-flash",
    "grok-4.6",
    "claude-sonnet-5-5",
    "claude-haiku-5-5",
    "gemini-4-argon",
    "gemini-3.8-flash",
    "gemini-3.5-flash-lite",
    "grok-4.7",
    "muse-spark-1.3",
    "muse-spark-1.2",
    "muse-spark-1.1",
    "muse-wonder-1.0",
    "minimax-m3",
    "minimax-m3.1-flash",
    "gpt-5.5",
    "deepseek-v4-flash",
  ],
  openclaw: [
    "gpt-5.6-sol",
    "gpt-5.6-terra",
    "gpt-5.6-luna",
    "gpt-6-astra",
    "gpt-6.1-sol",
    "gpt-6-sol",
    "gpt-6-luna",
    "deepseek-v4-pro",
    "deepseek-flash",
    "gemini-4-argon",
    "gemini-3.5-flash-lite",
    "gemini-3.8-flash",
    "glm-5.3",
    "glm-5.3-flash",
    "kimi-k3.1-pro",
    "kimi-k3",
    "kimi-k2.7-code",
    "grok-4.6",
    "claude-opus-5-5",
    "claude-opus-5",
    "claude-fable-5-1",
    "claude-sonnet-5",
    "claude-haiku-4-5",
    "claude-sonnet-5-5",
    "claude-haiku-5-5",
    "grok-4.7",
    "muse-spark-1.3",
    "muse-spark-1.2",
    "muse-spark-1.1",
    "muse-wonder-1.0",
    "minimax-m3",
    "minimax-m3.1-flash",
    "gpt-5.5",
    "gemini-3.5-flash",
    "claude-fable-5",
    "deepseek-v4-flash",
  ],
  pi: [
    "gpt-5.6-sol",
    "gpt-5.6-terra",
    "gpt-5.6-luna",
    "gpt-6-astra",
    "gpt-6.1-sol",
    "gpt-6-sol",
    "gpt-6-luna",
    "gemini-4-argon",
    "gemini-3.5-flash-lite",
    "gemini-3.8-flash",
    "deepseek-v4-pro",
    "deepseek-flash",
    "glm-5.3",
    "glm-5.3-flash",
    "kimi-k3.1-pro",
    "kimi-k3",
    "kimi-k2.7-code",
    "grok-4.6",
    "muse-spark-1.1",
    "muse-wonder-1.0",
    "muse-spark-1.3",
    "muse-spark-1.2",
    "claude-opus-5-5",
    "claude-opus-5",
    "claude-fable-5-1",
    "claude-sonnet-5",
    "claude-haiku-4-5",
    "claude-sonnet-5-5",
    "claude-haiku-5-5",
    "grok-4.7",
    "minimax-m3",
    "minimax-m3.1-flash",
    "gpt-5.5",
    "gemini-3.5-flash",
    "claude-fable-5",
    "deepseek-v4-flash",
  ],
  dsh: [
    "deepseek-v4-pro",
    "deepseek-flash",
    "kimi-k3.1-pro",
    "kimi-k3",
    "kimi-k2.7-code",
    "glm-5.3",
    "glm-5.3-flash",
    "grok-4.6",
    "gpt-6-astra",
    "gpt-6.1-sol",
    "gpt-6-sol",
    "gpt-6-luna",
    "gpt-5.6-sol",
    "gpt-5.6-terra",
    "claude-opus-5-5",
    "claude-opus-5",
    "claude-fable-5-1",
    "claude-sonnet-5",
    "gpt-5.6-luna",
    "claude-sonnet-5-5",
    "claude-haiku-5-5",
    "claude-haiku-4-5",
    "gemini-4-argon",
    "gemini-3.8-flash",
    "gemini-3.5-flash-lite",
    "grok-4.7",
    "muse-spark-1.3",
    "muse-spark-1.2",
    "muse-spark-1.1",
    "muse-wonder-1.0",
    "minimax-m3",
    "minimax-m3.1-flash",
    "deepseek-v4-flash",
  ],
  kimi_code: [
    "kimi-k3",
    "kimi-k3.1-pro",
    "kimi-k2.7-code",
    "deepseek-v4-pro",
    "deepseek-flash",
    "gpt-5.6-sol",
    "gpt-5.6-terra",
    "gpt-5.6-luna",
    "gpt-6-astra",
    "gpt-6.1-sol",
    "gpt-6-sol",
    "gpt-6-luna",
    "glm-5.3",
    "glm-5.3-flash",
    "grok-4.6",
    "claude-opus-5-5",
    "claude-opus-5",
    "claude-fable-5-1",
    "claude-sonnet-5",
    "claude-haiku-4-5",
    "claude-sonnet-5-5",
    "claude-haiku-5-5",
    "gemini-4-argon",
    "gemini-3.8-flash",
    "gemini-3.5-flash-lite",
    "grok-4.7",
    "muse-spark-1.3",
    "muse-spark-1.2",
    "muse-spark-1.1",
    "muse-wonder-1.0",
    "minimax-m3",
    "minimax-m3.1-flash",
    "gpt-5.5",
    "claude-fable-5",
    "deepseek-v4-flash",
  ],
  opencode: [
    "gpt-5.6-sol",
    "gpt-5.6-terra",
    "gpt-5.6-luna",
    "gpt-6-astra",
    "gpt-6.1-sol",
    "gpt-6-sol",
    "gpt-6-luna",
    "deepseek-v4-pro",
    "deepseek-flash",
    "glm-5.3",
    "glm-5.3-flash",
    "kimi-k3.1-pro",
    "kimi-k3",
    "kimi-k2.7-code",
    "grok-4.7",
    "grok-4.6",
    "muse-spark-1.1",
    "muse-wonder-1.0",
    "muse-spark-1.3",
    "muse-spark-1.2",
    "claude-opus-5-5",
    "claude-opus-5",
    "claude-fable-5-1",
    "claude-sonnet-5-5",
    "claude-sonnet-5",
    "claude-haiku-5-5",
    "claude-haiku-4-5",
    "gemini-4-argon",
    "gemini-3.8-flash",
    "gemini-3.5-flash-lite",
    "minimax-m3",
    "minimax-m3.1-flash",
    "gpt-5.5",
    "gemini-3.5-flash",
    "claude-fable-5",
    "deepseek-v4-flash",
  ],

  // Workspace-defined harness: model routing is determined at runtime from
  // the profile's declared capabilities; only harness-default is valid at
  // spec creation time.
  workspace_acp: ["harness-default"],
};

/**
 * Superseded model -> its current successor (MIRROR of `SUPERSEDED_LLMS` in
 * `py/` agent.core.spec). A superseded id stays in `allowedLlms` so persisted
 * specs keep validating and running; only new specs are refused it.
 */
export const SUPERSEDED_LLMS: Partial<Record<Llm, Llm>> = {
  "claude-fable-5": "claude-fable-5-1",
  "claude-sonnet-4-6": "claude-sonnet-5",
  "claude-opus-4-8": "claude-opus-5",
  "gpt-5.5": "gpt-5.6-sol",
  "gemini-3.5-flash": "gemini-3.8-flash",
  "deepseek-v4-flash": "deepseek-flash",
};

/** The successor of a superseded model, or null when `llm` is current. */
export function supersededBy(llm: string): Llm | null {
  return SUPERSEDED_LLMS[llm as Llm] ?? null;
}

/** The harnesses that run catalog models. pi, hermes, openclaw, opencode, dsh
 *  and kimi_code speak Chat Completions to a generic OpenAI-compatible
 *  provider; `claude_code` and `codex` reach OpenRouter's Anthropic Messages
 *  and Responses planes, and a supplier-served entry on that supplier's own
 *  plane. The ACP harnesses keep their own lists. Each one is a pre-installed harness plugin, declared in
 *  harness-catalog.json (@agent/spec/preinstalled-plugins). */
export const CATALOG_HARNESSES = HARNESS_AGENT_TYPES satisfies readonly AgentType[];


const CATALOG_BY_ID: ReadonlyMap<string, CatalogModel> = new Map(CATALOG_MODELS.map((model) => [model.id, model]));

/** The catalog model with this public id, or undefined. */
export function catalogModel(id: string): CatalogModel | undefined {
  return CATALOG_BY_ID.get(id);
}

/** Whether `agentType` runs catalog model `llm`: the runtime check that keeps a
 *  persisted spec valid. Offer a catalog model with `offersCatalogModel`. */
export function runsCatalogModel(agentType: string, llm: string): boolean {
  return CATALOG_BY_ID.has(llm) && (CATALOG_HARNESSES as readonly string[]).includes(agentType);
}

/** Catalog id prefixes a catalog harness is not offered because the model
 *  gateway refuses them on the only wire that harness speaks. The gateway serves
 *  `openai/gpt-*` and `xai/grok-*` on their vendor's own OpenAI-wire route, never
 *  OpenRouter's Anthropic plane, so Claude Code would start and then fail; and
 *  `anthropic/claude-*` only on the subscription pool's Anthropic Messages route
 *  (D-2072), so every harness that speaks only the OpenAI wire would too. */
const OPENAI_WIRE_UNREACHABLE = ["anthropic/claude-"] as const;
export const CATALOG_UNREACHABLE_PREFIXES: Partial<Record<AgentType, readonly string[]>> = {
  claude_code: ["openai/gpt-", "xai/grok-"],
  pi: OPENAI_WIRE_UNREACHABLE,
  hermes: OPENAI_WIRE_UNREACHABLE,
  openclaw: OPENAI_WIRE_UNREACHABLE,
  opencode: OPENAI_WIRE_UNREACHABLE,
  codex: OPENAI_WIRE_UNREACHABLE,
  dsh: OPENAI_WIRE_UNREACHABLE,
  kimi_code: OPENAI_WIRE_UNREACHABLE,
};

/** Whether catalog model `llm` is offered to a new spec on `agentType`: it is in
 *  the live catalog and runs there, the harness capability table offers catalog
 *  models on that harness, and the gateway reaches it on the harness's wire. */
export function offersCatalogModel(agentType: string, llm: string): boolean {
  return runsCatalogModel(agentType, llm) && harnessOffers(agentType as AgentType, "catalog")
    && !(CATALOG_UNREACHABLE_PREFIXES[agentType as AgentType] ?? []).some((prefix) => llm.startsWith(prefix));
}

/** Models offered in static menus, in `allowedLlms` order: the ones the harness
 * capability table offers a new agent (current and generally available; Cursor
 * offers only its account model). Cursor platform canaries are admitted
 * separately by the server. */
export const selectableLlms: Record<AgentType, Llm[]> = Object.fromEntries(
  AGENT_TYPES.map((agentType) => [
    agentType,
    allowedLlms[agentType].filter((llm) => harnessOffers(agentType, llm)),
  ]),
) as Record<AgentType, Llm[]>;

export const SELECTABLE_LLMS: Llm[] = [
  ...new Set(AGENT_TYPES.flatMap((agentType) => selectableLlms[agentType])),
];

/** Whether `llm` is permitted for `agentType` (mirrors `validate_compat` in `py/`).
 *  True for superseded ids too — this is the runtime check for persisted specs;
 *  gate new model choices with `isSelectable`. Catalog models count on the
 *  harnesses that run them. */
export function isCompatible(agentType: AgentType, llm: string): boolean {
  return (allowedLlms[agentType] as string[]).includes(llm) || runsCatalogModel(agentType, llm);
}

/** Whether a model choice is generally available for a new spec: a model of the
 *  static menu the harness capability table offers, or a catalog model the harness
 *  is offered. */
export function isSelectable(agentType: AgentType, llm: string): boolean {
  return (selectableLlms[agentType] as string[]).includes(llm) || offersCatalogModel(agentType, llm);
}

/** Why a NEW spec cannot use `llm` on `agentType`; a superseded model names its successor. */
export function modelUnavailableMessage(agentType: AgentType, llm: string): string {
  const successor = supersededBy(llm);
  if (successor && isCompatible(agentType, llm)) {
    return `${llm} is superseded by ${successor}; existing agents keep running, new agents must use a current model`;
  }
  return `${llm} is not available for ${AGENT_TYPE_META[agentType]?.label ?? agentType}`;
}

/** The harness a new agent runs on when its creator names none. pi runs every
 *  vendor's models, so the creator picks a model and never a harness. */
export const DEFAULT_AGENT_TYPE: AgentType = "pi";

/** The harness Sky runs on: its own setting, so a change to DEFAULT_AGENT_TYPE
 *  cannot change Sky. Sky runs on the Claude harness, on the person's own Claude
 *  plan when they connected one; a Sky still on another harness moves here the
 *  next time it is opened. */
export const SKY_AGENT_TYPE: Extract<AgentType, "pi" | "claude_code"> = "claude_code";

/** The default (recommended) model for an agent type — the first allowed model. */
export function defaultLlm(agentType: AgentType): Llm {
  return allowedLlms[agentType][0];
}

export type ModelSubscriptionProvider = "anthropic" | "openai" | "cursor" | "xai" | "meta";

/** The Codex models a ChatGPT plan serves: the ones OpenAI accepts from Codex
 *  signed in with a ChatGPT account. */
export const CHATGPT_PLAN_MODELS: ReadonlySet<string> = new Set([
  "gpt-6.1-sol",
  "gpt-6-astra",
  "gpt-5.6-sol",
  "gpt-5.6-terra",
  "gpt-5.6-luna",
  "gpt-5.5",
]);

/** Harnesses offering at least one model served by a ChatGPT subscription. */
export const CHATGPT_PLAN_HARNESSES: ReadonlySet<AgentType> = new Set(
  (Object.keys(allowedLlms) as AgentType[]).filter(agentType => allowedLlms[agentType].some(model => CHATGPT_PLAN_MODELS.has(model))),
);

/** Whether a subscription uses the harness's own login rather than protocol adaptation. */
export function nativeSubscriptionAuthentication(agentType: AgentType, provider: ModelSubscriptionProvider): boolean {
  if (provider === "openai" || provider === "anthropic") return nativePlanLoginOf(agentType) === provider;
  return true;
}

/** The Claude Code models a Claude plan serves: the ones Anthropic accepts
 *  from the pinned Claude Code CLI signed in with a subscription. A model the
 *  pinned CLI is too old for is refused there, whatever the plan allows. */
export const CLAUDE_PLAN_MODELS: ReadonlySet<string> = new Set([
  "claude-opus-5-5",
  "claude-sonnet-5-5",
  "claude-haiku-5-5",
  "claude-opus-5",
  "claude-fable-5-1",
  "claude-sonnet-5",
  "claude-haiku-4-5",
  "claude-sonnet-4-6",
  "claude-opus-4-8",
  "claude-fable-5",
]);

/** Which subscription serves a supported harness/model pair. Model entitlement
 *  follows the subscription provider; native authentication and the built-in
 *  protocol adapter preserve it independently of the selected harness. */
export function modelSubscriptionProviderFor(
  agentType: AgentType,
  llm: string,
): ModelSubscriptionProvider | null {
  if ((allowedLlms[agentType] as readonly string[]).includes(llm) && CLAUDE_PLAN_MODELS.has(llm)) return "anthropic";
  if ((allowedLlms[agentType] as readonly string[]).includes(llm) && CHATGPT_PLAN_MODELS.has(llm)) return "openai";
  if (agentType === "cursor" && llm === "harness-default") return "cursor";
  if (agentType === "grok_build" && llm === "harness-default") return "xai";
  if (agentType === "muse_code" && (llm === "harness-default" || llm === "muse-spark-1.2")) return "meta";
  return null;
}

/** Whether subscription recovery can keep the exact model on a paid backend. */
export function subscriptionApiFallbackEligible(agentType: AgentType, llm: string): boolean {
  return modelSubscriptionProviderFor(agentType, llm) !== null && llm !== "harness-default"
    && (traitsOf(agentType)?.subscriptionFallbackModels?.has(llm) ?? false);
}

/** The provider's name as a label ("Claude"); exhaustive over the providers so
 *  every surface (web, CLI, pods errors) names a plan from one place. */
export const MODEL_SUBSCRIPTION_PROVIDER_NAME: Record<ModelSubscriptionProvider, string> = {
  anthropic: "Claude",
  openai: "ChatGPT",
  cursor: "Cursor",
  xai: "Grok",
  meta: "Muse",
};

/** How each plan reads in a sentence ("your Claude subscription"); exhaustive
 *  over the providers so a new one cannot be mislabelled as another plan. */
export const MODEL_SUBSCRIPTION_PLAN_PHRASE: Record<ModelSubscriptionProvider, string> = {
  anthropic: "Claude subscription",
  openai: "ChatGPT plan",
  cursor: "Cursor plan",
  xai: "Grok subscription",
  meta: "Muse subscription",
};

/** A plan account's status. `connected` runs agents; `needs_reconnect` lost its
 *  credential; `org_disabled` signed in to an organization that refuses its
 *  harness (a Claude Team or Enterprise organization that turned off plan
 *  access for Claude Code), so nothing runs on it until it is reconnected. */
export const MODEL_SUBSCRIPTION_STATUSES = ["connected", "needs_reconnect", "org_disabled"] as const;
export type ModelSubscriptionStatus = (typeof MODEL_SUBSCRIPTION_STATUSES)[number];

/**
 * Whether a connected subscription powers NEW eligible agents without being
 * asked. Cursor is opt-in per agent: its composers still take a per-agent
 * account, so a connected Cursor plan is used only when an agent is switched
 * to it explicitly.
 */
export function modelSubscriptionAutoApplies(provider: ModelSubscriptionProvider): boolean {
  return provider !== "cursor";
}

// ---------------------------------------------------------------------------
// Capability GROUPS — the product-facing clusters, as pure data (UI garnish
// like icons/search text lives in the apps). The platform prompt preamble
// derives its capability-category labels from these; keep this list in sync
// with the compose UI, which builds its rich groups FROM these defs.
// ---------------------------------------------------------------------------
export type CapabilityGroupDef = {
  id: string;
  ids: CapabilityId[];
  /** Defaults to the first member's CAPABILITY_META label. */
  label?: string;
  description?: string;
  /** Who may call capabilities in this group. "environment" (default) = any agent in
   *  the session's environment; "agent" = only the agent that declares it in its manifest. */
  scope?: "environment" | "agent";
  /** Connector the person must have linked before this group is usable. Shown
   *  in Market and the composer; never auto-connected. */
  requires?: string;
  /** ToolModule id the right panel opens when the agent uses a capability from
   *  this group. The panel shows it for display / UX only — grant checks live
   *  at the relevant route, not in the panel. */
  panel?: string;
};

export const CAPABILITY_GROUP_DEFS: CapabilityGroupDef[] = [
  {
    id: "exa.web",
    ids: ["exa.search", "exa.contents"],
    label: "Search and read pages with TinyFish and Exa",
    description: "Search public web pages with TinyFish (Exa when TinyFish is busy) and fetch known URLs with Exa.",
  },
  {
    id: "tinyfish.web",
    ids: ["tinyfish.fetch", "tinyfish.browser"],
    label: "Browse with TinyFish's cloud browser",
    description: "Fetch JS-heavy pages and run browser-backed sessions with TinyFish.",
  },
  {
    id: "tinyfish.agent",
    ids: ["tinyfish.agent"],
    label: "Automate with TinyFish's cloud browser",
    description: "Execute bounded browser interactions from an explicit goal with TinyFish.",
  },
  { id: "dataforseo.serp", ids: ["dataforseo.serp"] },
  { id: "dataforseo.ai-keywords", ids: ["dataforseo.ai-keywords"] },
  { id: "dataforseo.llm-responses", ids: ["dataforseo.llm-responses"] },
  { id: "dataforseo.app-info", ids: ["dataforseo.app-info"] },
  { id: "dataforseo.app-search", ids: ["dataforseo.app-search"] },
  { id: "dataforseo.backlinks", ids: ["dataforseo.backlinks"] },
  { id: "dataforseo.business-reviews", ids: ["dataforseo.business-reviews"] },
  { id: "dataforseo.business-pinterest", ids: ["dataforseo.business-pinterest"] },
  { id: "dataforseo.content-analysis", ids: ["dataforseo.content-analysis"] },
  { id: "dataforseo.technologies", ids: ["dataforseo.technologies"] },
  { id: "dataforseo.keyword-data", ids: ["dataforseo.keyword-data"] },
  { id: "dataforseo.labs", ids: ["dataforseo.labs"] },
  { id: "dataforseo.amazon", ids: ["dataforseo.amazon"] },
  { id: "dataforseo.onpage", ids: ["dataforseo.onpage"] },
  { id: "gptimage.generate", ids: ["gptimage.generate"], label: "Generate images with GPT Image (legacy)", description: "Generate an image from a text prompt with the earlier GPT Image model." },
  { id: "rembg.remove-background", ids: ["rembg.remove-background"], label: "Remove backgrounds with rembg" },
  { id: "seedance.generate", ids: ["seedance.generate"], label: "Generate video with Seedance" },
  { id: "mm.i2v", ids: ["mm.i2v"], label: "Animate images with Wan 2.6", description: "Turn an image into a Wan 2.6 video." },
  { id: "wan.t2v", ids: ["wan.t2v"], label: "Generate video with Wan 2.7" },
  { id: "wan.i2v", ids: ["wan.i2v"], label: "Animate images with Wan 2.7", description: "Generate or extend a Wan 2.7 video from frames or a clip." },
  { id: "happyhorse.t2v", ids: ["happyhorse.t2v"], label: "Generate video with HappyHorse" },
  { id: "minimax.h3", ids: ["minimax.h3"], label: "Generate video with MiniMax H3" },
  { id: "fish-audio.transcribe", ids: ["fish-audio.transcribe"], label: "Transcribe with Fish Audio" },
  { id: "embedding.openai", ids: ["embedding.openai"], label: "Create embeddings with OpenAI" },
  { id: "embedding.voyage", ids: ["embedding.voyage"], label: "Create embeddings with Voyage" },
  { id: "rerank.voyage", ids: ["rerank.voyage"] },
  { id: "ocr.mistral", ids: ["ocr.mistral"] },
  { id: "exa.answer", ids: ["exa.answer"], label: "Answer with Exa" },
  { id: "googlemap.geocode", ids: ["googlemap.geocode"], label: "Geocode with Google Maps" },
  { id: "googlemap.places", ids: ["googlemap.places"], label: "Search places with Google Maps" },
  { id: "tinyfish.search", ids: ["tinyfish.search"], label: "Search with TinyFish only", description: "Search public web content with TinyFish alone, without Exa as a fallback or reading pages." },
  { id: "tinyfish.profile-list", ids: ["tinyfish.profile-list"] },
  { id: "meta.transcribe", ids: ["meta.transcribe"], label: "Transcribe with Muse" },
  { id: "minimax.tts", ids: ["minimax.tts"], label: "Read aloud with MiniMax" },
  { id: "elevenlabs.sound", ids: ["elevenlabs.sound"], label: "Generate sound effects with ElevenLabs" },
  { id: "elevenlabs.tts", ids: ["elevenlabs.tts"], label: "Read aloud with ElevenLabs" },
  { id: "elevenlabs.music", ids: ["elevenlabs.music"], label: "Compose music with ElevenLabs" },
  { id: "zai.transcribe", ids: ["zai.transcribe"], label: "Transcribe with GLM" },
  { id: "openai.transcribe", ids: ["openai.transcribe"], label: "Transcribe with Whisper" },
  { id: "fish-audio.tts", ids: ["fish-audio.tts"], label: "Read aloud with Fish Audio" },
  { id: "google.image", ids: ["google.image"], label: "Generate images with Gemini" },
  { id: "openai.image-2.5", ids: ["openai.image-2.5"], label: "Generate images with GPT Image 2.5" },
  { id: "wan.image", ids: ["wan.image"], label: "Generate images with Wan" },
  { id: "logo.lookup", ids: ["logo.lookup"] },
  { id: "openmeteo.weather", ids: ["openmeteo.weather"] },
  { id: "frankfurter.fx", ids: ["frankfurter.fx"] },
  { id: "dictionary.define", ids: ["dictionary.define"] },
  { id: "openlibrary.search", ids: ["openlibrary.search"] },
  { id: "googledns.resolve", ids: ["googledns.resolve"] },
  { id: "qrserver.create", ids: ["qrserver.create"] },
  { id: "recall.meeting-record", ids: ["recall.meeting-record"] },
  {
    id: "code-review",
    ids: ["code-review"],
    label: "Code Review",
    description: "Read GitHub pull requests and show them in the Code Review panel.",
    scope: "environment",
    requires: "github",
    panel: "pr",
  },
];

/**
 * How tool groups are listed as plugins: one card per job or vendor, each group one part of it. A card is a plugin
 * id of its own (`tool:<card id>`); switching it switches every group in it. Each group keeps its id (`tool:<group>`),
 * its own switch, billing and metering as a part, and every stored switch of it keeps working.
 * A group in no card and hosted by no other plugin is listed as its own card. A card lists only the groups that can be
 * sold, so its description names the job, never a vendor or a group that may not be listed; each part names its own.
 */
export type ToolCardDef = {
  id: string;
  label: string;
  description: string;
  groups: string[];
  /** A card a session can also reach as its own MCP server (`/api/v1/mcp?tool_card=<id>`): one typed tool per group, named
   *  `<prefix>_<group>`, each call a gateway run. Served only where `TOOL_CARD_MCP` names the card. */
  mcp?: { prefix: string };
};

export const TOOL_CARD_DEFS: ToolCardDef[] = [
  {
    id: "web-search",
    label: "Web search & scraping",
    description: "Search the web and read pages at known addresses.",
    groups: ["exa.web", "tinyfish.search", "exa.answer"],
  },
  {
    id: "dataforseo",
    label: "DataForSEO",
    description: "Search results, keywords, backlinks and on-page data for your sites and keywords.",
    groups: [
      "dataforseo.serp", "dataforseo.keyword-data", "dataforseo.labs", "dataforseo.backlinks", "dataforseo.onpage",
      "dataforseo.content-analysis", "dataforseo.technologies", "dataforseo.ai-keywords", "dataforseo.llm-responses",
      "dataforseo.business-reviews", "dataforseo.business-pinterest", "dataforseo.app-info", "dataforseo.app-search",
      "dataforseo.amazon",
    ],
    mcp: { prefix: "seo" },
  },
  {
    id: "image-generation",
    label: "Image generation",
    description: "Create images from a prompt and remove backgrounds.",
    groups: ["gptimage.generate", "openai.image-2.5", "google.image", "wan.image", "rembg.remove-background"],
  },
  {
    id: "video-generation",
    label: "Video generation",
    description: "Make videos from text or images.",
    groups: ["seedance.generate", "wan.t2v", "wan.i2v", "mm.i2v", "happyhorse.t2v", "minimax.h3"],
  },
  {
    id: "text-to-speech",
    label: "Text to speech",
    description: "Read text aloud in natural voices.",
    groups: ["elevenlabs.tts", "minimax.tts", "fish-audio.tts"],
  },
  {
    id: "music-and-sound",
    label: "Music & sound effects",
    description: "Generate music or sound effects.",
    groups: ["elevenlabs.music", "elevenlabs.sound"],
  },
  {
    id: "transcription",
    label: "Transcription",
    description: "Turn speech in audio and video into text.",
    groups: ["openai.transcribe", "fish-audio.transcribe", "zai.transcribe", "meta.transcribe"],
  },
  {
    id: "maps",
    label: "Maps & places",
    description: "Find addresses and places.",
    groups: ["googlemap.geocode", "googlemap.places"],
  },
  {
    id: "utilities",
    label: "Utilities",
    description: "Everyday lookups and small tools.",
    groups: ["openmeteo.weather", "frankfurter.fx", "dictionary.define", "openlibrary.search", "logo.lookup", "googledns.resolve", "qrserver.create"],
  },
];

/**
 * Tool groups listed as parts of another plugin rather than as a card: TinyFish's browser tools are parts of the
 * one Web browser. The notetaker (`recall.meeting-record`) is Meetings' member and Code Review is GitHub's, by their own
 * tables (pre-installed `members`, `PLUGIN_PRODUCTS`).
 */
export const TOOL_GROUP_HOSTS: Readonly<Record<string, string>> = {
  "tinyfish.web": "plugin:browser-use",
  "tinyfish.agent": "plugin:browser-use",
  "tinyfish.profile-list": "plugin:browser-use",
};

/** The plugin whose card lists this plugin as its parts instead of a card of its own: a hosted tool group's host, and
 *  the Web browser for every browser's saved logins (`browser:mine`, `browser:workspace`, `browser:shared:<id>`). */
export function pluginHostOf(pluginId: string): string | undefined {
  if (pluginId.startsWith("tool:")) return TOOL_GROUP_HOSTS[pluginId.slice("tool:".length)];
  return pluginId.startsWith("browser:") ? "plugin:browser-use" : undefined;
}

/** The switch that names, comma-separated, the tool cards served as MCP servers (`TOOL_CARD_MCP=dataforseo`). */
export const TOOL_CARD_MCP_SWITCH = "TOOL_CARD_MCP";

/** Whether a card is served as its own MCP server here: it has an MCP form and the switch names it. */
export function toolCardMcpEnabled(card: ToolCardDef, env: Record<string, string | undefined> = process.env): boolean {
  if (!card.mcp) return false;
  return (env[TOOL_CARD_MCP_SWITCH] ?? "").split(",").map((entry) => entry.trim()).includes(card.id);
}

/** The MCP tool a card's group is served as: `<prefix>_<group>`, the group's vendor dropped when every group on the
 *  card shares it (`dataforseo.keyword-data` → `seo_keyword_data`). */
export function toolCardMcpToolName(card: ToolCardDef & { mcp: { prefix: string } }, groupId: string): string {
  const vendor = (id: string) => id.slice(0, id.indexOf("."));
  const shared = card.groups.every((id) => vendor(id) === vendor(groupId));
  return `${card.mcp.prefix}_${(shared ? groupId.slice(groupId.indexOf(".") + 1) : groupId).replace(/[^A-Za-z0-9]+/g, "_")}`;
}

/** The card a tool group is a part of, or undefined. */
export function toolCardOfGroup(groupId: string): ToolCardDef | undefined {
  return TOOL_CARD_DEFS.find((card) => card.groups.includes(groupId));
}

/** A card by its id (the key of `tool:<id>`), or undefined. */
export function toolCardDef(id: string): ToolCardDef | undefined {
  return TOOL_CARD_DEFS.find((card) => card.id === id);
}

/** Resolved label of a group def (explicit label, else first member's). */
export function capabilityGroupLabel(def: CapabilityGroupDef): string {
  return def.label ?? CAPABILITY_META[def.ids[0]].label;
}

// ---------------------------------------------------------------------------
// Friendly labels for non-technical users (shown in the wizard's type & model step).
// ---------------------------------------------------------------------------

export const AGENT_TYPE_META: Record<
  AgentType,
  {
    label: string;
    provider?: string;
    blurb: string;
    /** Display-only list of native tools the harness brings with it (e.g. Bash,
     *  Edit, Read). These are not capability grants — the harness owns them and
     *  `nativeToolPolicy` governs them. Shown in the composer as "Comes with …".
     *  Empty/absent = no display entry. Only populate from verified harness source. */
    builtinTools?: string[];
  }
> = {
  ...Object.fromEntries(ACP_AGENT_TYPES.map((agentType) => [agentType, {
    label: ACP_AGENTS[agentType].label,
    blurb: ACP_AGENTS[agentType].description,
  }])) as Record<(typeof ACP_AGENT_TYPES)[number], { label: string; blurb: string }>,
  jev: {
    label: "Jev Ultrafast",
    provider: "Browser Use",
    blurb: "Browser automation with TypeSafe Jev decisions and DeepSeek Flash text entry.",
  },
  hermes: {
    label: "Hermes",
    blurb:
      "Nous Research's general-purpose agent. Works with any model. Start here if unsure.",
  },
  claude_code: {
    label: "Claude Code",
    blurb: "Great for coding and file work. Uses Claude models.",
  },
  codex: {
    label: "Codex",
    blurb: "OpenAI's coding agent. Works with GPT, Claude, DeepSeek, Kimi, GLM and Grok.",
  },
  openclaw: {
    label: "OpenClaw",
    blurb: "Always-on, autonomous agent for long-running goals.",
  },
  pi: {
    label: "pi",
    blurb: "Minimal, fast coding agent with live steering. Works with any model.",
  },
  dsh: {
    label: "DeepSeek Harness",
    provider: "DeepSeek",
    blurb: "DeepSeek's first-party coding agent. Uses DeepSeek models.",
  },
  kimi_code: {
    label: "Kimi Code",
    provider: "Moonshot",
    blurb: "Moonshot's first-party coding agent. Works with any model.",
  },
  opencode: {
    label: "opencode",
    blurb: "The open-source coding agent with live steering. Works with any model.",
  },
  workspace_acp: {
    label: "Workspace harness",
    blurb: "A workspace-defined harness installed from a custom ACP profile.",
  },
};

/** What the platform must know about a harness before it starts one. An absent harness or trait means no. */
export const HARNESS_TRAITS: Partial<Record<AgentType, {
  /** The execution protocols on which its sessions enforce native tool policies. */
  nativeToolPolicyProtocols?: readonly string[];
  /** Carries the persistent browser profile and may be handed a login by its person. */
  browserProfile?: boolean;
  /** Needs the agent-browser skill to drive that profile; a harness with a browser of its own does not. */
  agentBrowserSkill?: boolean;
  /** Runs on a person's Mac and mirrors its conversations to the cloud. */
  macMirror?: boolean;
  /** The plan whose own login this harness signs in with, instead of protocol adaptation. */
  nativePlanLogin?: "anthropic" | "openai";
  /** The models whose subscription turns may fall back to a paid backend on the same model. */
  subscriptionFallbackModels?: ReadonlySet<string>;
  /** Accepts native context pushed into its running turn. */
  nativeContext?: boolean;
}>> = {
  hermes: { browserProfile: true, nativePlanLogin: "openai" },
  claude_code: { nativeToolPolicyProtocols: ["legacy"], browserProfile: true, agentBrowserSkill: true, macMirror: true,
    nativePlanLogin: "anthropic", subscriptionFallbackModels: CLAUDE_PLAN_MODELS, nativeContext: true },
  codex: { nativeToolPolicyProtocols: ["legacy", "runs"], browserProfile: true, agentBrowserSkill: true, macMirror: true,
    nativePlanLogin: "openai", subscriptionFallbackModels: CHATGPT_PLAN_MODELS },
  pi: { nativePlanLogin: "openai" },
  opencode: { nativePlanLogin: "openai" },
  openclaw: { nativePlanLogin: "openai" },
  muse_code: { subscriptionFallbackModels: new Set(["muse-spark-1.2"]) },
};

function traitsOf(agentType: string) {
  const key = agentType.toLowerCase();
  return Object.hasOwn(HARNESS_TRAITS, key) ? HARNESS_TRAITS[key as AgentType] : undefined;
}

/** The harnesses that run on a person's Mac and mirror their conversations. */
export const MAC_MIRROR_HARNESSES = (Object.keys(HARNESS_TRAITS) as AgentType[]).filter((agentType) => HARNESS_TRAITS[agentType]?.macMirror);

/** Whether a value names a harness that runs on a person's Mac and mirrors its conversations. */
export function isMacMirrorHarness(value: unknown): value is "claude_code" | "codex" {
  return typeof value === "string" && (MAC_MIRROR_HARNESSES as string[]).includes(value);
}

/** Whether this harness accepts native context pushed into its running turn. Either spelling of the harness. */
export function acceptsNativeContext(agentType: string): boolean {
  return traitsOf(agentType)?.nativeContext === true;
}

/** The plan whose own login this harness signs in with, or null when it signs in by protocol adaptation. */
export function nativePlanLoginOf(agentType: string): "anthropic" | "openai" | null {
  return traitsOf(agentType)?.nativePlanLogin ?? null;
}

/** Whether a session of this harness on this execution protocol enforces native tool policies. The harness may be
 *  named in its stored spelling (`CLAUDE_CODE`) or its product spelling (`claude_code`). */
export function enforcesNativeToolPolicy(agentType: string, protocol: string): boolean {
  return traitsOf(agentType)?.nativeToolPolicyProtocols?.includes(protocol) ?? false;
}

/** Whether a session of this harness enforces native tool policies on any execution protocol. */
export function enforcesNativeToolPolicyAtAll(agentType: string): boolean {
  return (traitsOf(agentType)?.nativeToolPolicyProtocols?.length ?? 0) > 0;
}

export const LLM_META: Record<Llm, { label: string; provider: string }> = {
  "typesafe/jev-1.13": { label: "Jev 1.13", provider: "TypeSafe" },
  "harness-default": { label: "Agent default", provider: "Your connected account" },
  "claude-fable-5-1": { label: "Claude Fable 5.1", provider: "Anthropic" },
  "claude-fable-5": { label: "Claude Fable 5", provider: "Anthropic" },
  "claude-opus-5-5": { label: "Claude Opus 5.5", provider: "Anthropic" },
  "claude-opus-5": { label: "Claude Opus 5", provider: "Anthropic" },
  "claude-sonnet-5-5": { label: "Claude Sonnet 5.5", provider: "Anthropic" },
  "claude-haiku-5-5": { label: "Claude Haiku 5.5", provider: "Anthropic" },
  "claude-sonnet-5": { label: "Claude Sonnet 5", provider: "Anthropic" },
  "claude-haiku-4-5": { label: "Claude Haiku 4.5", provider: "Anthropic" },
  "claude-opus-4-8": { label: "Claude Opus 4.8", provider: "Anthropic" },
  "claude-sonnet-4-6": { label: "Claude Sonnet 4.6", provider: "Anthropic" },
  "gpt-6.1-sol": { label: "GPT-6.1 Sol", provider: "OpenAI" },
  "gpt-6-sol": { label: "GPT-6 Sol", provider: "OpenAI" },
  "gpt-6-luna": { label: "GPT-6 Luna", provider: "OpenAI" },
  "gpt-5.6-sol": { label: "GPT-5.6 Sol", provider: "OpenAI" },
  "gpt-5.6-luna": { label: "GPT-5.6 Luna", provider: "OpenAI" },
  "gpt-5.6-terra": { label: "GPT-5.6 Terra", provider: "OpenAI" },
  "gpt-6-astra": { label: "GPT-6 Astra", provider: "OpenAI" },
  "gpt-5.5": { label: "GPT-5.5", provider: "OpenAI" },
  "deepseek-v4-pro": { label: "DeepSeek V4 Pro", provider: "DeepSeek" },
  "deepseek-flash": { label: "DeepSeek V4.1 Flash", provider: "DeepSeek" },
  "deepseek-v4-flash": { label: "DeepSeek V4.1 Flash (legacy ID)", provider: "DeepSeek" },
  "gemini-4-argon": { label: "Gemini 4 Argon", provider: "Google" },
  "gemini-3.5-flash-lite": { label: "Gemini 3.5 Flash-Lite", provider: "Google" },
  "gemini-3.8-flash": { label: "Gemini 3.8 Flash", provider: "Google" },
  "gemini-3.5-flash": { label: "Gemini 3.5 Flash", provider: "Google" },
  "glm-5.3": { label: "GLM-5.3", provider: "Zhipu" },
  "glm-5.3-flash": { label: "GLM-5.3-Flash", provider: "Zhipu" },
  "kimi-k3.1-pro": { label: "Kimi K3.1 Pro", provider: "Moonshot" },
  "kimi-k3": { label: "Kimi K3", provider: "Moonshot" },
  "kimi-k2.7-code": { label: "Kimi K2.7 Code", provider: "Moonshot" },
  "grok-4.6": { label: "Grok 4.6", provider: "xAI" },
  "grok-4.7": { label: "Grok 4.7", provider: "xAI" },
  "muse-spark-1.1": { label: "Muse Spark 1.1", provider: "Meta" },
  "muse-wonder-1.0": { label: "Muse Wonder 1.0", provider: "Meta" },
  "muse-spark-1.3": { label: "Muse Spark 1.3", provider: "Meta" },
  "muse-spark-1.2": { label: "Muse Spark 1.2", provider: "Meta" },
  "minimax-m3": { label: "MiniMax-M3", provider: "MiniMax" },
  "minimax-m3.1-flash": { label: "MiniMax-M3.1-Flash", provider: "MiniMax" },
};

// ---------------------------------------------------------------------------
// Draft spec shape — the JSON authored by both create UIs and persisted into the
// AgentSpec.* JSON columns (instructions / skills /
// customData). All list fields default to []. Secret values are NOT spec
// data — they live encrypted in SecretValue, managed via the secrets step.
// ---------------------------------------------------------------------------

export interface InstructionFile {
  /** Logical filename, must end in .md. */
  name: string;
  content: string;
}

/** RFC-0073: a skill attached to the spec — a store reference or a GitHub
 *  repository whose `.claude/skills/` is scanned at every pod boot. */
export type SkillRef =
  | { type: "skill"; skillId: string; version?: string }
  | { type: "github"; url: string; ref?: string; tokenSecretRef?: string };

/** Which of a server's tools the agent may see; include wins over exclude. */
export interface McpToolFilter {
  include?: string[];
  exclude?: string[];
}

/** A remote streamable-HTTP MCP server attached to a spec. */
export interface McpServerRef {
  type: "url";
  name: string;
  url: string;
  tools?: McpToolFilter;
  /** Platform-stamped at provision, never authored: the env var holding the
   *  bearer placeholder the harness's MCP client sends for this server. */
  auth_env?: string;
}

/** Registry packages pre-installed in a pod before the harness starts.
 *  Held on an Environment, stamped into the pod spec at provision — never
 *  authored on the spec directly. */
export interface Packages {
  apt?: string[];
  pip?: string[];
  npm?: string[];
}

/** An Environment's egress mode (CMA shape). `limited` admits only the listed
 *  hosts (bare names or one leading `*.` label), optionally the spec's MCP
 *  hosts and the package registries, plus what the platform itself needs. */
export type Networking =
  | { type: "unrestricted" }
  | { type: "limited"; allowed_hosts: string[]; allow_mcp_servers: boolean; allow_package_managers: boolean };

export interface CustomDataSource {
  id: string;
  name: string;
  kind: CustomDataKind;
  scope: SecretScope;
  description?: string;
  /** Pointer to the source; never the bytes. */
  uri?: string;
  config?: Record<string, string>;
}

/** The full editable draft held by both create UIs (a partial AgentSpec). */
export interface DraftSpec {
  id: string;
  slug: string;
  version: number;
  schemaVersion: number;
  status: "DRAFT" | "PUBLISHED" | "ARCHIVED";
  name: string;
  description: string;
  agentType: AgentType;
  llm: string;
  instructions: InstructionFile[];
  skills: SkillRef[];
  customData: CustomDataSource[];
  capabilities: CapabilityId[];
}

// ---------------------------------------------------------------------------
// zod schemas — one per wizard step + composite publish schema. The chat
// `update_spec` tool validates partial patches against `specPatchSchema`.
// ---------------------------------------------------------------------------

const slugRe = /^[a-z0-9_]+$/;
const envKeyRe = /^[A-Za-z0-9_]+$/;
/** Normalize historical persisted grants and requests to the public identity. */
export function canonicalCapabilityId(value: unknown): unknown {
  if (value === "viggle.h3") return "minimax.h3";
  return value;
}

export const capabilityIdInputSchema = z.preprocess(canonicalCapabilityId, z.enum(CAPABILITY_IDS));
export const capabilitiesSchema = z.array(capabilityIdInputSchema).default([]);

/** Dedupe and order capability ids as the catalog lists them — the one shape
 *  the `capabilities` grant list is written to the spec and served to pods in. */
export function canonicalCapabilities(ids: Iterable<CapabilityId>): CapabilityId[] {
  const has = new Set(ids);
  return CAPABILITY_IDS.filter((id) => has.has(id));
}

/** Parse a stored `capabilities` column into the canonical grant list. Unknown
 *  or malformed contents grant nothing — a retired id must fail closed.
 *
 *  Platform-managed IDs (PLATFORM_CAPABILITY_IDS) are stripped before
 *  validation because capabilitiesSchema only knows the public CAPABILITY_IDS
 *  enum.  Without stripping, a column that mixes platform grants with user
 *  grants would cause safeParse to fail-close and return [] — silently
 *  disabling all user capabilities on any spec that has a platform grant. */
export function capabilityGrantsFrom(column: unknown): CapabilityId[] {
  // Non-array values (null, undefined, strings, objects) grant nothing.
  // This is the correct fail-closed behaviour: a stored scalar cannot be
  // iterated, so we never call .filter on a non-array.
  if (!Array.isArray(column)) return [];
  const stripped = column.filter(
    (v) => !PLATFORM_CAPABILITY_IDS.includes(v as PlatformCapabilityId),
  );
  const parsed = capabilitiesSchema.safeParse(stripped);
  return parsed.success ? canonicalCapabilities(parsed.data) : [];
}

// ---------------------------------------------------------------------------
// Capability permission policies — per-spec gate that precedes grant checks.
// ---------------------------------------------------------------------------

/** How the platform acts before invoking a granted capability.
 *  - `always_allow`: proceed immediately (default — preserves existing behaviour).
 *  - `always_ask`: pause and ask the user before each invocation.
 *  - `auto`: reserved for future policy evaluation; currently fails closed to `always_ask`.
 */
export type CapabilityPermissionPolicy = "always_allow" | "always_ask" | "auto";

export const CAPABILITY_PERMISSION_POLICIES = ["always_allow", "always_ask", "auto"] as const;

const capabilityPermissionPolicySchema: z.ZodType<CapabilityPermissionPolicy> = z.enum(
  CAPABILITY_PERMISSION_POLICIES,
);

/** Parse an `AgentSpecPolicyMap.policies` JSONB value into a typed map.
 *
 *  The argument is the value of the platform-owned `policies` column on the
 *  separate `AgentSpecPolicyMap` table (keyed by `specId`, FK→AgentSpec cascade
 *  delete), NOT `clientMetadata` on `AgentSpec` (which is caller-owned and must
 *  not carry security semantics).
 *
 *  Non-object values return an empty map. Unknown capability ids are ignored,
 *  while malformed policies for known ids fail closed to `always_ask`. */
export function capabilityPoliciesFrom(capabilityPolicies: unknown): Partial<Record<CapabilityId, CapabilityPermissionPolicy>> {
  if (!capabilityPolicies || typeof capabilityPolicies !== "object" || Array.isArray(capabilityPolicies)) return {};
  const result: Partial<Record<CapabilityId, CapabilityPermissionPolicy>> = {};
  for (const [key, value] of Object.entries(capabilityPolicies as Record<string, unknown>)) {
    const parsedId = capabilityIdInputSchema.safeParse(key);
    const parsedPolicy = capabilityPermissionPolicySchema.safeParse(value);
    if (parsedId.success) {
      // Fail closed: an unrecognised policy value becomes always_ask rather than
      // silently falling through to the always_allow default in policyForCapability.
      result[parsedId.data] = parsedPolicy.success ? parsedPolicy.data : "always_ask";
    }
  }
  return result;
}

/** Resolve the effective policy for one capability id.
 *  Falls back to `always_allow` when no explicit policy is set (preserves existing behaviour).
 *
 * Gateway capabilities execute through the /v1/run handler, which currently
 * has no per-capability policy enforcement.  Until that handler also consults
 * the policy, treating gateway capabilities as `always_allow` prevents the
 * policy system from advertising a gate that does not exist for those IDs. */
export function policyForCapability(
  policies: Partial<Record<CapabilityId, CapabilityPermissionPolicy>>,
  capabilityId: CapabilityId,
): CapabilityPermissionPolicy {
  if ((GATEWAY_CAPABILITY_IDS as readonly string[]).includes(capabilityId)) return "always_allow";
  return policies[capabilityId] ?? "always_allow";
}

/**
 * Returns a human-readable error message if `capabilityPolicies` assigns a policy
 * to any gateway capability id, or null if the value is clean.
 *
 * Gateway capabilities execute through `/v1/run`, which performs no
 * per-capability policy enforcement.  Accepting a non-`always_allow` policy
 * for a gateway capability would create a security configuration that appears
 * active but has no effect.
 *
 * Call this on every AgentSpec write path that accepts the `capabilityPolicies`
 * field (not `clientMetadata`).
 */
export function gatewayCapabilityPolicyError(capabilityPolicies: unknown): string | null {
  if (!capabilityPolicies || typeof capabilityPolicies !== "object" || Array.isArray(capabilityPolicies)) return null;
  const badIds = Object.keys(capabilityPolicies as Record<string, unknown>).filter(
    (key) => (GATEWAY_CAPABILITY_IDS as readonly string[]).includes(key),
  );
  if (!badIds.length) return null;
  return (
    `capabilityPolicies: gateway capabilities cannot be assigned a policy (${badIds.join(", ")}). ` +
    `These capabilities execute through a separate plane that performs no per-capability enforcement.`
  );
}

/** Extract platform-managed capability IDs from a stored capabilities column.
 *  Returns only IDs present in PLATFORM_CAPABILITY_IDS; unknown values are
 *  dropped (fail-closed). Caller must preserve these when rewriting the column
 *  in response to a public PATCH so that operator grants are not silently lost. */
export function platformCapabilityGrantsFrom(column: unknown): PlatformCapabilityId[] {
  const arr = Array.isArray(column) ? column : [];
  return arr.filter((v): v is PlatformCapabilityId =>
    PLATFORM_CAPABILITY_IDS.includes(v as PlatformCapabilityId),
  );
}

/** All capability IDs whose group carries scope "environment" (or no explicit
 *  scope — the default is "environment"). These are granted to every session
 *  in an environment unless that environment lists the id in tools.disabled.
 *
 *  Excludes retired IDs (e.g. social-boost.catalog) — they parse for
 *  backward-compat but are never granted, listed, or validated as enabled.
 *  Platform-only IDs (PLATFORM_CAPABILITY_IDS) are intentionally absent from
 *  CAPABILITY_IDS and therefore never appear here. */
export function environmentScopedCapabilityIds(): CapabilityId[] {
  const retiredSet = new Set<string>(RETIRED_CAPABILITY_IDS);
  // Build the set of IDs covered by CAPABILITY_GROUP_DEFS (one group per id).
  const grouped = new Map<CapabilityId, "environment" | "agent">();
  for (const group of CAPABILITY_GROUP_DEFS) {
    for (const id of group.ids) {
      grouped.set(id, group.scope ?? "environment");
    }
  }
  // Any ID not mentioned in the defs defaults to environment-scoped.
  // Retired IDs are excluded: they are never granted or listed.
  return CAPABILITY_IDS.filter(
    (id) => !retiredSet.has(id) && (grouped.get(id) ?? "environment") === "environment",
  );
}

/** D-493 set: costly tools that start in each default environment's
 *  tools.disabled and go through the ask-to-enable path. */
export const COSTLY_CAPABILITY_IDS: readonly CapabilityId[] = [
  "seedance.generate",
  "mm.i2v",
  "wan.t2v",
  "wan.i2v",
  "happyhorse.t2v",
  "minimax.h3",
  "tinyfish.agent",
  "dataforseo.serp",
  "dataforseo.ai-keywords",
  "dataforseo.llm-responses",
  "dataforseo.app-info",
  "dataforseo.app-search",
  "dataforseo.backlinks",
  "dataforseo.business-reviews",
  "dataforseo.business-pinterest",
  "dataforseo.content-analysis",
  "dataforseo.technologies",
  "dataforseo.keyword-data",
  "dataforseo.labs",
  "dataforseo.amazon",
  "dataforseo.onpage",
] as const;

/** Product requirements and Session additions share one grant resolver across
 * public configuration reads, provisioning instructions, and host authorization.
 *
 * RFC-0123 (stage 1): grants now include environment-scoped capabilities minus
 * any ids listed in environmentTools.disabled, unioned with grants from the
 * spec (agent-scoped ids after the data migration; all spec ids during the
 * transition) and any runs-session addon overlay. */
export function sessionCapabilityGrantsFrom(
  session: { executionProtocol?: string; productConfiguration?: unknown; addons?: unknown },
  spec: { capabilities?: unknown; productManaged?: boolean } | null | undefined,
  environmentTools?: { disabled?: unknown } | null,
): CapabilityId[] {
  // Environment-scoped grants: all env-scoped IDs minus the environment's
  // disabled list. A null/absent environmentTools means nothing is disabled.
  const disabledSet = new Set<string>(
    Array.isArray(environmentTools?.disabled) ? environmentTools.disabled as string[] : [],
  );
  const envGrants = environmentScopedCapabilityIds().filter((id) => !disabledSet.has(id));

  // Spec / session grants (legacy and runs paths).
  let specGrants: CapabilityId[];
  if (session.executionProtocol !== "runs" || !spec?.productManaged) {
    specGrants = capabilityGrantsFrom(spec?.capabilities);
  } else {
    const base = session.productConfiguration as { addons?: { capabilities?: unknown } } | null;
    const overlay = session.addons as { capabilities?: unknown } | null;
    specGrants = canonicalCapabilities([...capabilityGrantsFrom(base?.addons?.capabilities), ...capabilityGrantsFrom(overlay?.capabilities)]);
  }

  // Union: environment grants take effect for all sessions; spec grants add
  // any agent-scoped ids not covered by the environment. canonicalCapabilities
  // dedupes and restores catalog order.
  return canonicalCapabilities([...envGrants, ...specGrants]);
}

// Step 1 — Basics
export const basicsSchema = z.object({
  name: z.string().trim().min(1, "Give your agent a name."),
  description: z.string().default(""),
});

// Step 2 — Type & model (cross-field: llm ∈ allowed(agentType))
export const typeSchema = z
  .object({
    agentType: z.enum(AGENT_TYPES),
    llm: z.string().min(1, "Pick a model."),
  })
  .refine((v) => isCompatible(v.agentType, v.llm), {
    path: ["llm"],
    message: "This model isn't available for the selected agent type.",
  });

export const instructionFileSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "File name is required.")
    .endsWith(".md", "File name must end with .md"),
  content: z.string().default(""),
});

// Step 3 — Instructions
export const instructionsSchema = z.object({
  instructions: z.array(instructionFileSchema).superRefine((arr, ctx) => {
    const names = arr.map((f) => f.name);
    if (new Set(names).size !== names.length) {
      ctx.addIssue({ code: "custom", message: "Duplicate file names." });
    }
  }),
});

/** RFC-0073: a store skill attached by reference. `version` is `"latest"`
 *  (default) or a concrete revision id (`skr_…`), resolved at provision. */
export const storeSkillRefSchema = z.object({
  type: z.literal("skill"),
  skillId: z.string().min(1, "A skill id is required."),
  version: z.string().min(1).default("latest"),
});

/** RFC-0073 §7: skills loaded from a repository's root `.claude/skills/` at
 *  every pod boot — shallow clone + one-level scan, no store objects. */
export const githubSkillRefSchema = z.object({
  type: z.literal("github"),
  url: z
    .string()
    .url()
    .refine((u) => u.startsWith("https://"), "Repository URL must be https."),
  ref: z.string().min(1).optional().describe("Branch or commit SHA; default branch when omitted."),
  tokenSecretRef: z
    .string()
    .min(1)
    .optional()
    .describe("Agent secret key holding a clone token for private repos."),
});

export const skillRefSchema = z.discriminatedUnion("type", [
  storeSkillRefSchema,
  githubSkillRefSchema,
]);

/** Short display label for a skill entry (previews, summaries). */
export function skillRefLabel(ref: SkillRef): string {
  return ref.type === "skill"
    ? `${ref.skillId}@${ref.version ?? "latest"}`
    : `${ref.url}${ref.ref ? `@${ref.ref}` : ""}`;
}

/** The spec's skills, with duplicate targets rejected. */
export const skillsArraySchema = z
  .array(skillRefSchema)
  .superRefine((arr, ctx) => {
    const targets = arr.map((s) => (s.type === "skill" ? `skill:${s.skillId}` : `github:${s.url}`));
    if (new Set(targets).size !== targets.length) {
      ctx.addIssue({ code: "custom", message: "Duplicate skill entries." });
    }
  });

/** Reject non-https, private, link-local, loopback and .internal targets — a
 *  spec-authored MCP url is dialed by the pod, so it is an SSRF surface. */
export function isPublicHttpsUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== "https:") return false;
  const host = url.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".internal") || host.endsWith(".local")) return false;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return false;
  if (host.includes(":")) return false;
  return host.includes(".");
}

/** Tier check for a spec's MCP servers; null when the pairing is allowed. */
export function mcpTierError(
  agentType: AgentType,
  servers: { name: string; tools?: McpToolFilter }[],
): string | null {
  if (servers.length === 0) return null;
  if (!takesMcpServers(agentType)) {
    return `${agentType} agents do not support MCP servers; wrap the server's tools as a CLI skill instead`;
  }
  if (!filtersMcpTools(agentType)) {
    const filtered = servers
      .filter((s) => (s.tools?.include?.length ?? 0) + (s.tools?.exclude?.length ?? 0) > 0)
      .map((s) => s.name);
    if (filtered.length > 0) {
      return `${agentType} cannot enforce per-tool filtering; remove \`tools\` from ${filtered.join(", ")} or choose a filter-capable harness`;
    }
  }
  return null;
}

const PACKAGE_NAME_FORBIDDEN = /[\s;|&$`(){}[\]*?\\'"]/;

export const packageNameSchema = z
  .string()
  .min(1)
  .max(512)
  .refine((n) => !PACKAGE_NAME_FORBIDDEN.test(n), {
    message: "package name has shell-significant characters",
  });

const mcpToolFilterSchema = z.object({
  include: z.array(z.string().min(1)).max(200).default([]),
  exclude: z.array(z.string().min(1)).max(200).default([]),
});

export const mcpServerSchema = z.object({
  type: z.literal("url").default("url"),
  name: z.string().min(1).max(255),
  url: z
    .string()
    .url()
    .refine((u) => isPublicHttpsUrl(u), {
      message: "url must be https to a public host",
    }),
  tools: mcpToolFilterSchema.optional(),
});

export const mcpServersSchema = z.array(mcpServerSchema).max(20);

/** The lifecycle events a hook can be bound to.
 *  Mirrors HookEvent in py agent.core.spec (contract-tested). */
export const HOOK_EVENTS = [
  "pre_session_start",
  "session_start",
  "user_prompt_submit",
  "pre_tool_use",
  "post_tool_use",
  "stop",
  "session_end",
] as const;
export type HookEvent = (typeof HOOK_EVENTS)[number];

/** The events a harness's own hook system fires; the pod runtime runs every
 *  other event, and every event of a harness absent here.
 *  Mirrors NATIVE_HOOK_EVENTS in py agent.core.spec (contract-tested). */
export const NATIVE_HOOK_EVENTS: Partial<Record<AgentType, readonly HookEvent[]>> = {
  claude_code: ["user_prompt_submit", "pre_tool_use", "post_tool_use", "stop"],
  codex: ["user_prompt_submit", "pre_tool_use", "post_tool_use", "stop"],
};

/** Whether a hook on `event` can stop what it precedes on `agentType`. Only a
 *  harness's own hook system sits in front of a prompt or a tool call. */
export function hookCanBlock(agentType: AgentType, event: HookEvent): boolean {
  return (
    (event === "user_prompt_submit" || event === "pre_tool_use") &&
    (NATIVE_HOOK_EVENTS[agentType]?.includes(event) ?? false)
  );
}

/** A shell command run in the pod at a lifecycle event. */
export interface HookRef {
  event: HookEvent;
  command: string;
  /** Narrows a tool event to tool names in the harness's own vocabulary:
   *  names separated by `|`, with `.*` as the only wildcard. */
  matcher?: string;
  timeout_s?: number;
}

const HOOK_MATCHER = /^(?:[A-Za-z0-9_-]|\.\*)+(?:\|(?:[A-Za-z0-9_-]|\.\*)+)*$/;

export const hookSchema = z
  .object({
    event: z.enum(HOOK_EVENTS),
    command: z
      .string()
      .min(1)
      .max(4000)
      // Unicode mode treats a valid surrogate pair as one code point.
      .refine((value) => !/[\u0000\uD800-\uDFFF]/u.test(value), {
        message: "command must be plain text without a NUL character",
      }),
    matcher: z
      .string()
      .min(1)
      .max(255)
      .refine((value) => HOOK_MATCHER.test(value), {
        message: "matcher must be tool names separated by |, with .* as the only wildcard",
      })
      .optional(),
    timeout_s: z.number().int().min(1).max(600).optional(),
  })
  .strict()
  .refine((hook) => hook.matcher === undefined || hook.event === "pre_tool_use" || hook.event === "post_tool_use", {
    message: "matcher applies only to pre_tool_use and post_tool_use hooks",
    path: ["matcher"],
  });

export const hooksSchema = z.array(hookSchema).max(20);

// ---------------------------------------------------------------------------
// Layered policies
// ---------------------------------------------------------------------------

export const POLICY_RULE_KINDS = ["TOOL_CALL", "SPEND_CAP", "CALL_COUNT", "CAPABILITY"] as const;
export type PolicyRuleKind = (typeof POLICY_RULE_KINDS)[number];

export const POLICY_ACTIONS = ["allow", "ask", "deny"] as const;
export type PolicyAction = (typeof POLICY_ACTIONS)[number];

/** Wire shape for a TOOL_CALL policy rule's config. */
export interface ToolCallPolicyConfig {
  action: PolicyAction;
  /** Glob of tool names: exact names and `|`-separated alternatives, `.*` wildcard. */
  matcher?: string;
  /** Text found anywhere in the shell command that triggers this rule (evaluated case-insensitively); `*` stands for any text. */
  commandPatterns?: string[];
}

/** Wire shape for a SPEND_CAP policy rule's config. */
export interface SpendCapPolicyConfig {
  /** Soft threshold in USD micros — triggers an ASK; null = no soft warning. */
  warnUsdMicros?: number | null;
  /** Hard cap in USD micros — triggers a DENY. */
  hardCapUsdMicros: number;
}

/** Wire shape for a CALL_COUNT policy rule's config. */
export interface CallCountPolicyConfig {
  limitPerSession: number;
}

/** Wire shape for a CAPABILITY policy rule's config: a partial capability policy map.
 *  A platform capability id takes "allow" or "deny" only. */
export type CapabilityPolicyConfig = Partial<Record<CapabilityId | PlatformCapabilityId, PolicyAction>>;

/** Discriminated union of all policy-rule config shapes. */
export type PolicyRuleConfig =
  | { kind: "TOOL_CALL"; config: ToolCallPolicyConfig }
  | { kind: "SPEND_CAP"; config: SpendCapPolicyConfig }
  | { kind: "CALL_COUNT"; config: CallCountPolicyConfig }
  | { kind: "CAPABILITY"; config: CapabilityPolicyConfig };

/** Layer in the workspace → agent → session stack. */
export type PolicyLayer = "workspace" | "agent" | "session";

/** A resolved policy rule as returned by the effective-policy endpoint. */
export interface PolicyRuleView {
  id: string;
  name: string;
  kind: PolicyRuleKind;
  enabled: boolean;
  config: unknown;
  layer: PolicyLayer;
  position: number;
  createdAt: string;
  updatedAt: string;
}

const toolCallPolicyConfigSchema = z
  .object({
    action: z.enum(POLICY_ACTIONS),
    matcher: z
      .string()
      .min(1)
      .max(255)
      .refine((v) => /^(?:[A-Za-z0-9_:.-]|\.\*)+(?:\|(?:[A-Za-z0-9_:.-]|\.\*)+)*$/.test(v), {
        message: "matcher must be tool names or patterns separated by |",
      })
      .optional(),
    commandPatterns: z.array(z.string().min(1).max(500)).max(20).optional(),
  })
  .strict();

const spendCapPolicyConfigSchema = z
  .object({
    warnUsdMicros: z.number().int().min(0).nullish(),
    hardCapUsdMicros: z.number().int().min(1),
  })
  .strict()
  .refine((c) => !c.warnUsdMicros || c.warnUsdMicros < c.hardCapUsdMicros, {
    message: "warnUsdMicros must be less than hardCapUsdMicros",
  });

const callCountPolicyConfigSchema = z
  .object({ limitPerSession: z.number().int().min(1).max(100_000) })
  .strict();

const capabilityPolicyConfigSchema = z.record(z.string(), z.enum(POLICY_ACTIONS)).superRefine((obj, ctx) => {
  for (const [k, action] of Object.entries(obj)) {
    if ((PLATFORM_CAPABILITY_IDS as readonly string[]).includes(k)) {
      if (action === "ask") ctx.addIssue({ code: "custom", message: `${k} accepts allow or deny`, path: [k] });
    } else if (!(CAPABILITY_IDS as readonly string[]).includes(k)) {
      ctx.addIssue({ code: "custom", message: `unknown capability id: ${k}`, path: [k] });
    }
  }
});

const policyRuleBaseSchema = z.object({
  name: z.string().min(1).max(128),
  enabled: z.boolean().default(true),
  position: z.number().int().min(0).max(9999).default(0),
});

export const policyRuleSchema = z
  .discriminatedUnion("kind", [
    policyRuleBaseSchema.extend({ kind: z.literal("TOOL_CALL"), config: toolCallPolicyConfigSchema }),
    policyRuleBaseSchema.extend({ kind: z.literal("SPEND_CAP"), config: spendCapPolicyConfigSchema }),
    policyRuleBaseSchema.extend({ kind: z.literal("CALL_COUNT"), config: callCountPolicyConfigSchema }),
    policyRuleBaseSchema.extend({ kind: z.literal("CAPABILITY"), config: capabilityPolicyConfigSchema }),
  ]);

/** Schema for partial updates (PATCH): kind is not patchable; all other fields optional. */
export const policyRulePatchSchema = z.object({
  name: z.string().min(1).max(128).optional(),
  enabled: z.boolean().optional(),
  position: z.number().int().min(0).max(9999).optional(),
  config: z.union([
    toolCallPolicyConfigSchema,
    spendCapPolicyConfigSchema,
    callCountPolicyConfigSchema,
    capabilityPolicyConfigSchema,
  ]).optional(),
});

export type PolicyRuleInput = z.infer<typeof policyRuleSchema>;
export type PolicyRulePatch = z.infer<typeof policyRulePatchSchema>;

export const packagesSchema = z.object({
  apt: z.array(packageNameSchema).max(32).default([]),
  pip: z.array(packageNameSchema).max(32).default([]),
  npm: z.array(packageNameSchema).max(32).default([]),
});

const egressHostSchema = z
  .string()
  .min(1)
  .max(253)
  .regex(/^(\*\.)?([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z0-9]([a-z0-9-]*[a-z0-9])?$/i, "bare hostname or *.example.com wildcard");

export const networkingSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("unrestricted") }),
  z.object({
    type: z.literal("limited"),
    allowed_hosts: z.array(egressHostSchema).max(32).default([]),
    allow_mcp_servers: z.boolean().default(false),
    allow_package_managers: z.boolean().default(false),
  }),
]);

// Step 4 — Skills
export const skillsSchema = z.object({
  skills: skillsArraySchema,
});

export const customDataSchema = z.object({
  id: z.string().min(1),
  name: z.string().regex(slugRe, "Lowercase slug (letters, numbers, _)."),
  kind: z.enum(["spreadsheet", "doc", "private_api", "other"]),
  scope: z.enum(["creator", "user"]).default("creator"),
  description: z.string().optional(),
  uri: z.string().optional(),
  config: z.record(z.string(), z.string()).default({}),
});

// Step 5 — Custom data
export const dataSchema = z.object({
  customData: z.array(customDataSchema).superRefine((arr, ctx) => {
    const names = arr.map((d) => d.name);
    if (new Set(names).size !== names.length) {
      ctx.addIssue({ code: "custom", message: "Duplicate data source names." });
    }
  }),
});

/** The step name -> schema map used by saveDraftStep. */
export const stepSchemas = {
  basics: basicsSchema,
  type: typeSchema,
  instructions: instructionsSchema,
  skills: skillsSchema,
  data: dataSchema,
} as const;

export type StepName = keyof typeof stepSchemas;

/** Zod schema for the platform-owned `capabilityPolicies` map on AgentSpec.
 *  Maps capability ids to their permission policy; absent keys default to always_allow. */
export const capabilityPoliciesSchema = z.record(
  capabilityIdInputSchema,
  capabilityPermissionPolicySchema,
);

export type CapabilityPoliciesInput = z.infer<typeof capabilityPoliciesSchema>;

/** Owner-controlled permission for native tools, independent of capability grants. */
export const nativeToolPolicySchema = z.enum(["always_allow", "always_ask"]);
export type NativeToolPolicy = z.infer<typeof nativeToolPolicySchema>;

// Whole-spec publish schema. Composed of the per-step slices plus the
// cross-field compatibility refinement (llm must be allowed for the agentType).
export const publishSchema = z
  .object({
    name: z.string().trim().min(1, "Give your agent a name."),
    description: z.string().default(""),
    agentType: z.enum(AGENT_TYPES),
    llm: z.string().min(1, "Pick a model."),
    instructions: z.array(instructionFileSchema),
    skills: z.array(skillRefSchema),
    customData: z.array(customDataSchema),
    capabilities: capabilitiesSchema,
    /** Platform-owned capability permission-policy map. Absent keys default to always_allow. */
    capabilityPolicies: capabilityPoliciesSchema.optional(),
  })
  .refine((v) => isCompatible(v.agentType, v.llm), {
    path: ["llm"],
    message: "This model isn't available for the selected agent type.",
  });

// Partial patch schema used by the chat `update_spec` tool.
// Every field is optional — the server merges into the current draft then runs
// the whole-spec validation.
export const specPatchSchema = z
  .object({
    name: z.string().trim().min(1).optional(),
    description: z.string().optional(),
    agentType: z.enum(AGENT_TYPES).optional(),
    llm: z.string().optional(),
    instructions: z.array(instructionFileSchema).optional(),
    skills: z.array(skillRefSchema).optional(),
    customData: z.array(customDataSchema).optional(),
    capabilities: capabilitiesSchema.optional(),
    // capabilityPolicies is intentionally absent: the chat update_spec tool cannot
    // set it because Guild's applySpecPatch does not persist it (the policy map
    // lives in a separate AgentSpecPolicyMap table on the asteroids side and is
    // written exclusively via PATCH /api/v1/agents/:id).  Including it here would
    // create an accept-and-drop field.
  })
  .partial();

export type SpecPatch = z.infer<typeof specPatchSchema>;

// ---------------------------------------------------------------------------
// Publish blockers — human-readable reasons a draft can't be published yet.
// Shared by the wizard's review step and the chat completeness indicator.
// Creator-secret value completeness is checked server-side.
// ---------------------------------------------------------------------------

export function publishBlockers(draft: DraftSpec): string[] {
  const blockers: string[] = [];
  if (!draft.name.trim()) blockers.push("Your agent needs a name.");
  if (!draft.llm) blockers.push("Pick a model.");
  else if (!isCompatible(draft.agentType, draft.llm)) {
    blockers.push("The selected model isn't available for this agent type.");
  }
  const result = publishSchema.safeParse(draft);
  if (!result.success) {
    for (const issue of result.error.issues) {
      const msg = issue.message;
      if (!blockers.includes(msg)) blockers.push(msg);
    }
  }
  return blockers;
}

export { CHANNEL_IDS, CONNECTION_SUPPORT_KEY, DEFAULT_CONNECTION_SUPPORT, connectionSupportSchema, connectionSupportFrom, connectionSupportMetadata, parseConnectionSupport, supportsChannel, supportsConnectors, type ChannelId, type ConnectionSupport } from "./connection-support";

export * from "./question";

export { isHeadingTitle, mentionsModelPlan, promptBody, promptTitleLine, redactModelPlanRecord, redactModelPlanToolCall } from './import-redact';
export { SECRET_PATTERNS as IMPORT_SECRET_PATTERNS, TEXT_ATTACHMENT_MEDIA_TYPES as IMPORT_TEXT_ATTACHMENT_MEDIA_TYPES, UnsafeImportError, ci as importPatternCaseInsensitive, encodedPayloads as importEncodedPayloads, redactLine as redactImportLine, redactPlainText as redactImportPlainText, redactSecretValues as redactImportSecretValues, isCanonicalBase64 as isCanonicalImportBase64, unsafeNumberSpans as unsafeImportNumberSpans, hasDuplicateJsonKeys as hasDuplicateImportJsonKeys } from './import-redact';
export type { EncodedPayload as ImportEncodedPayload, RedactionHits as ImportRedactionHits, SecretPattern as ImportSecretPattern } from './import-redact';
export * from "./code-review";
export * from "./trace-content";

export * from "./interaction-mode";
export * from "./session-permission-mode";
export { enforcesNativeToolApproval, filtersMcpTools, NATIVE_TOOL_APPROVAL_PROTOCOLS, takesMcpServers } from "./harness-capabilities";

// ---------------------------------------------------------------------------
// Workspace harness profile — mirrors py/agent/core/src/agent/core/spec.py
// HarnessProfile. Used by the TS harness store and pods provisioning.
// ---------------------------------------------------------------------------

export const harnessProfileSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9_-]{1,39}$/),
  name: z.string().min(1).max(200),
  version: z.string().min(1).max(128),
  // Absent only when placement is "remote" (the harness has no local
  // distribution; the maker's process connects the relay instead).
  // For placement "hosted" the distribution must be kind "oci" with a
  // digest-pinned image reference.
  distribution: z.union([
    // Standard ACP distribution: npx, uvx, or binary (in_sandbox).
    z.record(z.string(), z.unknown()).refine(
      (d) => "npx" in d || "uvx" in d || "binary" in d,
      { message: "distribution must contain at least one of: npx, uvx, binary, or oci" },
    ).refine(
      (d) => ["npx", "uvx"].every((kind) => !(kind in d) || typeof (d[kind] as { package?: unknown } | null)?.package === "string"),
      { message: 'distribution npx and uvx must name their package: { "npx": { "package": "<name>@<version>" } }' },
    ),
    // OCI distribution for hosted-placement harnesses: a digest-pinned image.
    z.object({
      oci: z.object({
        // Must be registry/name@sha256:64hexchars — digest-pinned.
        image: z.string().regex(
          /^[^@]+@sha256:[0-9a-f]{64}$/,
          "oci.image must be a digest-pinned reference: <registry>/<name>@sha256:<64-hex-digest>",
        ),
      }),
    }),
  ]).optional(),
  // Optional catalog fields the installer reads.
  auth_command: z.array(z.string()).optional(),
  bundled_mcp_servers: z.array(z.record(z.string(), z.unknown())).optional(),
  configuration_files: z.array(z.record(z.string(), z.unknown())).optional(),
  credential_args: z.record(z.string(), z.unknown()).optional(),
  graceful_exit_timeout_seconds: z.number().optional(),
  home_directories: z.array(z.string()).optional(),
  managed_model_id_template: z.string().optional(),
  native_provider_setup: z.record(z.string(), z.unknown()).optional(),
  pipeline: z.string().optional(),
  prerequisites: z.record(z.string(), z.unknown()).optional(),
  request_timeout_seconds: z.number().optional(),
  requirements: z.array(z.string()).optional(),
  session_close_before_exit: z.boolean().optional(),
  session_config_options: z.record(z.string(), z.unknown()).optional(),
  session_load_supported: z.boolean().optional(),
  session_parameters: z.record(z.string(), z.unknown()).optional(),
  subscription_files: z.boolean().optional(),
  docker_target: z.string().optional(),
  // Profile extensions for workspace harnesses.
  tools: z.array(z.object({ id: z.string(), kind: z.string(), title: z.string().optional(), requires: z.record(z.string(), z.unknown()).optional() })).optional(),
  features: z.array(z.string()).optional(),
  // Set by provisioning, never by a maker: "remote" tells the pod its brain
  // connects over the harness route and nothing is installed.
  placement: z.enum(["in_sandbox", "remote"]).optional(),
});

export type HarnessProfile = z.infer<typeof harnessProfileSchema>;
export * from "./session-source";

export * from "./channel-billing";

export * from "./input-scope";
export * from "./route-input";
export { TASK_KINDS, TASK_KIND_SET, isTaskKindId, type TaskKindId } from "./task-kinds";

export * from "./channel-experience";
export * from "./chat-setup";
export { describeSchedule, formatRunTime } from "./routine-schedule";
export { CARRY_LIMITS } from "./carry-limits";
