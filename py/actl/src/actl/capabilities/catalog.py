"""Curated actl capability catalog.

This is product data, not live provider discovery. Only include capabilities
that have a passing live E2E path through the platform capability route
(RFC-0057).
"""

from __future__ import annotations

from typing import Literal

from actl.capabilities.contracts import (
    AgentCapabilityCatalogEntry,
    CapabilityLimit,
    CapabilityPricing,
    FieldType,
    FunctionExample,
    FunctionField,
    FunctionObjectSchema,
)


def _schema(*fields: FunctionField) -> FunctionObjectSchema:
    return FunctionObjectSchema(fields)


def _field(
    name: str,
    type_: FieldType,
    description: str,
    *,
    required: bool = False,
    default: object | None = None,
    enum_values: tuple[str, ...] = (),
    min: int | float | None = None,
    max: int | float | None = None,
    examples: tuple[object, ...] = (),
    redaction: Literal["none", "partial", "full"] = "none",
) -> FunctionField:
    return FunctionField(
        name=name,
        type=type_,
        description=description,
        required=required,
        default=default,
        enum_values=enum_values,
        min=min,
        max=max,
        examples=examples,
        redaction=redaction,
    )


def _output(*names: tuple[str, FieldType, str]) -> FunctionObjectSchema:
    return _schema(
        *[
            FunctionField(name=name, type=type_, description=description, required=True)
            for name, type_, description in names
        ]
    )


def _example(label: str, command: str, input: dict[str, object], summary: str) -> FunctionExample:
    return FunctionExample(
        label=label,
        command=command,
        input=input,
        expected_output_summary=summary,
    )


def _entry(
    *,
    id: str,
    function_name: str,
    vendor: str,
    display_name: str,
    summary: str,
    description: str,
    aliases: tuple[str, ...],
    safety: str,
    cost_class: str,
    pricing: CapabilityPricing,
    input: FunctionObjectSchema,
    output: FunctionObjectSchema,
    examples: tuple[FunctionExample, ...],
    default_for_function: bool = False,
    keywords: tuple[str, ...] = (),
    limit: CapabilityLimit | None = None,
    related: tuple[str, ...] = (),
) -> AgentCapabilityCatalogEntry:
    return AgentCapabilityCatalogEntry(
        id=id,
        function_name=function_name,
        vendor=vendor,
        display_name=display_name,
        summary=summary,
        description=description,
        aliases=aliases,
        safety=safety,  # type: ignore[arg-type]
        cost_class=cost_class,  # type: ignore[arg-type]
        pricing=pricing,
        input=input,
        output=output,
        examples=examples,
        default_for_function=default_for_function,
        search_keywords=keywords,
        default_limit=limit or CapabilityLimit(timeout_ms=30000),
        related_capability_ids=related,
    )


WEB_SEARCH_INPUT = _schema(
    _field(
        "query",
        "string",
        "Search query text sent to the web search provider.",
        required=True,
        examples=("best CRM alternatives 2026",),
    ),
    _field(
        "limit",
        "integer",
        "Maximum number of search results to return.",
        default=8,
        min=1,
        max=20,
    ),
)
WEB_FETCH_INPUT = _schema(
    _field("url", "url", "Public URL to fetch.", required=True),
    _field(
        "format",
        "enum",
        "Returned content format.",
        default="markdown",
        enum_values=("markdown", "text", "json"),
    ),
)
IMAGE_GEN_INPUT = _schema(
    _field("prompt", "string", "Image prompt.", required=True, redaction="partial"),
    _field(
        "size",
        "enum",
        "Output image size.",
        default="1024x1024",
        enum_values=("1024x1024", "1024x1536", "1536x1024"),
    ),
)
VIDEO_GEN_INPUT = _schema(
    _field("prompt", "string", "Video prompt.", required=True, redaction="partial"),
    _field("duration", "integer", "Duration in seconds.", default=5, min=1, max=10),
    _field("ratio", "enum", "Aspect ratio.", default="16:9", enum_values=("16:9", "9:16", "1:1")),
)
VOICE_TRANSCRIBE_INPUT = _schema(
    _field("audio", "file", "Audio or video file to transcribe.", required=True, redaction="partial"),
    _field("language", "string", "Language code or auto.", default="auto"),
    _field("format", "enum", "Transcript output format.", default="text", enum_values=("text", "json", "srt")),
)

CATALOG: tuple[AgentCapabilityCatalogEntry, ...] = (
    _entry(
        id="exa.search",
        function_name="web.search",
        vendor="exa",
        display_name="Search web",
        summary="Search public web pages.",
        description="Find public web pages and return sourced search results.",
        aliases=("web-search",),
        safety="read",
        cost_class="metered-low",
        pricing=CapabilityPricing("run", "provider-estimated"),
        input=WEB_SEARCH_INPUT,
        output=_output(
            ("results", "array", "Search result objects."),
            ("provider", "string", "Resolved provider."),
        ),
        examples=(
            _example(
                "Search public pages",
                'actl capability web.search query="best CRM alternatives 2026" limit=8 --vendor exa',
                {"query": "best CRM alternatives 2026", "limit": 8},
                "Returns a list of sourced web results.",
            ),
        ),
        default_for_function=True,
        keywords=("search", "web", "research", "internet"),
        limit=CapabilityLimit(timeout_ms=30000, max_results=20),
    ),
    _entry(
        id="exa.contents",
        function_name="web.fetch",
        vendor="exa",
        display_name="Fetch web page",
        summary="Fetch content for a known public URL.",
        description="Retrieve readable public URL content as markdown, text, or JSON metadata.",
        aliases=("web-fetch",),
        safety="read",
        cost_class="metered-low",
        pricing=CapabilityPricing("page", "provider-estimated"),
        input=WEB_FETCH_INPUT,
        output=_output(
            ("url", "url", "Fetched URL."),
            ("content", "string", "Normalized content."),
            ("provider", "string", "Resolved provider."),
        ),
        examples=(
            _example(
                "Fetch markdown",
                'actl capability web.fetch url="https://example.com" format=markdown --vendor exa',
                {"url": "https://example.com", "format": "markdown"},
                "Returns normalized page content.",
            ),
        ),
        default_for_function=True,
        keywords=("fetch", "scrape", "contents", "url", "page"),
        limit=CapabilityLimit(timeout_ms=30000, max_bytes=2_000_000),
        related=("tinyfish.fetch",),
    ),
    _entry(
        id="tinyfish.fetch",
        function_name="web.fetch",
        vendor="tinyfish",
        display_name="Fetch JS-heavy page",
        summary="Fetch a public URL with a browser-backed fallback.",
        description="Explicit JS-heavy/browser fallback for pages Exa cannot fetch statically.",
        aliases=("web-fetch",),
        safety="read",
        cost_class="metered-low",
        pricing=CapabilityPricing("page", "provider-estimated"),
        input=WEB_FETCH_INPUT,
        output=_output(
            ("url", "url", "Fetched URL."),
            ("content", "string", "Normalized content."),
            ("provider", "string", "Resolved provider."),
        ),
        examples=(
            _example(
                "Fetch JS page",
                'actl capability web.fetch url="https://example.com/app" --vendor tinyfish',
                {"url": "https://example.com/app"},
                "Returns browser-rendered page content.",
            ),
        ),
        keywords=("fetch", "browser", "javascript", "js-heavy"),
        limit=CapabilityLimit(timeout_ms=60000, max_bytes=2_000_000),
        related=("exa.contents", "tinyfish.browser"),
    ),
    _entry(
        id="tinyfish.browser",
        function_name="web.browser",
        vendor="tinyfish",
        display_name="Browser session",
        summary="Reserve a remote browser session for a public page.",
        description="Returns connection details for a session; it does not execute browser interactions.",
        aliases=("browser",),
        safety="read",
        cost_class="metered-high",
        pricing=CapabilityPricing("minute", "provider-estimated"),
        input=_schema(
            _field("url", "url", "Public URL to open.", required=True),
            _field("task", "string", "Legacy hint retained for compatibility; session creation does not execute it.", default="extract readable content"),
        ),
        output=_output(
            ("url", "url", "Opened URL."),
            ("content", "string", "Session id and connection URLs encoded as JSON."),
            ("provider", "string", "Resolved provider."),
        ),
        examples=(
            _example(
                "Create browser session",
                'actl capability web.browser url="https://example.com/app" --vendor tinyfish',
                {"url": "https://example.com/app"},
                "Returns browser session connection details.",
            ),
        ),
        keywords=("browser", "javascript", "session", "page"),
        limit=CapabilityLimit(timeout_ms=120000, max_duration_sec=120),
    ),
    _entry(
        id="tinyfish.agent",
        function_name="web.automate",
        vendor="tinyfish",
        display_name="Browser automation",
        summary="Execute a bounded browser goal on a public page.",
        description="Runs browser interactions and returns the completed structured result.",
        aliases=("browser-agent",),
        safety="public-action",
        cost_class="approval-required",
        pricing=CapabilityPricing("step", "provider-estimated", approval_threshold_usd=1.6),
        input=_schema(
            _field("url", "url", "Public URL where the automation starts.", required=True),
            _field("goal", "string", "Browser goal to execute.", required=True, redaction="partial"),
        ),
        output=_output(
            ("url", "url", "Starting URL."),
            ("provider", "string", "Resolved provider."),
            ("goal", "string", "Executed browser goal."),
            ("status", "string", "Terminal automation status."),
            ("runId", "string", "Automation run id."),
            ("steps", "integer", "Supplier-reported billable steps."),
            ("result", "object", "Completed structured result."),
        ),
        examples=(
            _example(
                "Extract a product table",
                'actl capability web.automate url="https://example.com/products" goal="Open the catalog and return product names and prices" --vendor tinyfish',
                {"url": "https://example.com/products", "goal": "Open the catalog and return product names and prices"},
                "Returns the completed structured result and billable step count.",
            ),
        ),
        keywords=("browser", "automation", "click", "form", "extract"),
        limit=CapabilityLimit(timeout_ms=120000, max_cost_usd=4.8, max_bytes=1048576, max_duration_sec=90),
        related=("tinyfish.fetch", "tinyfish.browser"),
    ),
    _entry(
        id="dataforseo.serp",
        function_name="serp.search",
        vendor="dataforseo",
        display_name="Search SERP",
        summary="Fetch SEO/SERP data.",
        description="SEO/SERP data wrapper, not the default web search path.",
        aliases=("serp",),
        safety="read",
        cost_class="metered-low",
        pricing=CapabilityPricing("run", "provider-estimated"),
        input=_schema(
            _field("query", "string", "SERP query.", required=True),
            _field("locale", "string", "Search locale.", default="en-US"),
            _field("limit", "integer", "Maximum organic results.", default=10, min=1, max=100),
        ),
        output=_output(
            ("results", "array", "SERP result objects."),
            ("provider", "string", "Resolved provider."),
        ),
        examples=(
            _example(
                "Search Google SERP",
                'actl capability serp.search query="crm software" locale=en-US --vendor dataforseo',
                {"query": "crm software", "locale": "en-US"},
                "Returns SERP result objects.",
            ),
        ),
        keywords=("seo", "serp", "google", "organic"),
        limit=CapabilityLimit(timeout_ms=60000, max_results=100),
    ),
    _entry(
        id="gptimage.generate",
        function_name="image.generate",
        vendor="gptimage",
        display_name="Generate image",
        summary="Generate an image.",
        description="Create an image from a text prompt through GPT Image.",
        aliases=("image-gen",),
        safety="generate",
        cost_class="metered-high",
        pricing=CapabilityPricing("asset", "provider-estimated", approval_threshold_usd=1.0),
        input=IMAGE_GEN_INPUT,
        output=_output(
            ("assetId", "asset-ref", "Guild asset id."),
            ("mimeType", "string", "Output MIME type."),
            ("provider", "string", "Resolved provider."),
        ),
        examples=(
            _example(
                "Generate product image",
                'actl capability image.generate prompt="product hero shot" size=1024x1024 --vendor gptimage --out hero.png',
                {"prompt": "product hero shot", "size": "1024x1024"},
                "Writes or returns a generated image asset.",
            ),
        ),
        default_for_function=True,
        keywords=("image", "generate", "gpt", "picture"),
        limit=CapabilityLimit(timeout_ms=300000, max_cost_usd=1.0, max_bytes=20_000_000),
    ),
    _entry(
        id="rembg.remove-background",
        function_name="image.remove_background",
        vendor="rembg",
        display_name="Remove image background",
        summary="Remove an image background.",
        description="Cheap deterministic image background removal utility.",
        aliases=("image-background-remove",),
        safety="transform",
        cost_class="metered-low",
        pricing=CapabilityPricing("asset", "provider-estimated"),
        input=_schema(
            _field("image", "file", "Input image file.", required=True, redaction="partial"),
        ),
        output=_output(
            ("assetId", "asset-ref", "Guild asset id."),
            ("mimeType", "string", "Output MIME type."),
            ("provider", "string", "Resolved provider."),
        ),
        examples=(
            _example(
                "Remove background",
                "actl capability image.remove_background image=photo.png --vendor rembg",
                {"image": "photo.png"},
                "Writes or returns an image with a transparent background.",
            ),
        ),
        keywords=("image", "background", "remove", "transparent"),
        limit=CapabilityLimit(timeout_ms=60000, max_bytes=20_000_000),
    ),
    _entry(
        id="seedance.generate",
        function_name="video.generate",
        vendor="seedance",
        display_name="Generate video",
        summary="Generate a video.",
        description="Active text-to-video wrapper.",
        aliases=("video-gen",),
        safety="generate",
        cost_class="metered-high",
        pricing=CapabilityPricing("second", "provider-estimated", approval_threshold_usd=5.0),
        input=VIDEO_GEN_INPUT,
        output=_output(
            ("assetId", "asset-ref", "Guild asset id."),
            ("mimeType", "string", "Output MIME type."),
            ("provider", "string", "Resolved provider."),
        ),
        examples=(
            _example(
                "Generate product reveal",
                'actl capability video.generate prompt="cinematic product reveal" duration=5 ratio=16:9 --vendor seedance --out reveal.mp4',
                {"prompt": "cinematic product reveal", "duration": 5, "ratio": "16:9"},
                "Writes or returns a generated video asset.",
            ),
        ),
        default_for_function=True,
        keywords=("video", "generate", "seedance", "text-to-video"),
        limit=CapabilityLimit(timeout_ms=300000, max_cost_usd=5.0, max_duration_sec=10),
    ),
    _entry(
        id="mm.i2v",
        function_name="video.from_image",
        vendor="alibaba",
        display_name="Image to video",
        summary="Generate a video from an image.",
        description="Explicit image-to-video wrapper.",
        aliases=("image-to-video",),
        safety="generate",
        cost_class="metered-high",
        pricing=CapabilityPricing("second", "provider-estimated", approval_threshold_usd=5.0),
        input=_schema(
            _field("image", "file", "Input image file.", required=True, redaction="partial"),
            _field("prompt", "string", "Motion/video prompt.", required=True, redaction="partial"),
            _field("duration", "integer", "Duration in seconds.", default=5, min=1, max=10),
        ),
        output=_output(
            ("assetId", "asset-ref", "Guild asset id."),
            ("mimeType", "string", "Output MIME type."),
            ("provider", "string", "Resolved provider."),
        ),
        examples=(
            _example(
                "Animate image",
                'actl capability video.from_image image=still.png prompt="slow camera push" --vendor alibaba',
                {"image": "still.png", "prompt": "slow camera push"},
                "Writes or returns a generated video asset.",
            ),
        ),
        keywords=("video", "image-to-video", "animate"),
        limit=CapabilityLimit(timeout_ms=300000, max_cost_usd=5.0, max_duration_sec=10),
    ),
    _entry(
        id="fish-audio.transcribe",
        function_name="voice.transcribe",
        vendor="fish-audio",
        display_name="Transcribe voice with Fish Audio",
        summary="Transcribe audio or video with Fish Audio.",
        description="Default transcription wrapper; live verification passed while Whisper was rate-limited.",
        aliases=("voice-transcription",),
        safety="transform",
        cost_class="metered-low",
        pricing=CapabilityPricing("minute", "provider-estimated"),
        input=VOICE_TRANSCRIBE_INPUT,
        output=_output(
            ("text", "string", "Transcript text."),
            ("language", "string", "Detected or requested language."),
            ("provider", "string", "Resolved provider."),
        ),
        examples=(
            _example(
                "Transcribe with Fish Audio",
                "actl capability voice.transcribe audio=voice.webm language=auto --vendor fish-audio",
                {"audio": "voice.webm", "language": "auto"},
                "Returns clean transcript text by default.",
            ),
        ),
        default_for_function=True,
        keywords=("voice", "transcribe", "stt", "fish", "audio"),
        limit=CapabilityLimit(timeout_ms=120000, max_bytes=50_000_000, max_duration_sec=3600),
    ),
)


EXPECTED_CAPABILITY_IDS = tuple(entry.id for entry in CATALOG)


def all_entries() -> list[AgentCapabilityCatalogEntry]:
    return list(CATALOG)


def functions() -> list[str]:
    return sorted({entry.function_name for entry in CATALOG})


def find_entry(function_name: str, vendor: str | None = None) -> AgentCapabilityCatalogEntry:
    if vendor == "mm":
        vendor = "alibaba"
    matches = [entry for entry in CATALOG if entry.function_name == function_name]
    if not matches:
        raise KeyError(function_name)
    if vendor is not None:
        for entry in matches:
            if entry.vendor == vendor:
                return entry
        raise KeyError(f"{function_name} --vendor {vendor}")
    defaults = [entry for entry in matches if entry.default_for_function]
    if len(defaults) == 1:
        return defaults[0]
    if len(matches) == 1:
        return matches[0]
    raise ValueError(f"ambiguous vendor for {function_name}: {', '.join(e.vendor for e in matches)}")
