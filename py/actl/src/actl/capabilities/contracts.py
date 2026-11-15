"""Typed capability contracts for the curated RFC-0029 catalog."""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from typing import Literal
from urllib.parse import urlparse

from actl.api import UsageError

FieldType = Literal[
    "string",
    "integer",
    "number",
    "boolean",
    "enum",
    "url",
    "file",
    "asset-ref",
    "array",
    "object",
]


@dataclass(frozen=True)
class FunctionField:
    name: str
    type: FieldType
    description: str
    required: bool = False
    default: object | None = None
    enum_values: tuple[str, ...] = ()
    min: int | float | None = None
    max: int | float | None = None
    examples: tuple[object, ...] = ()
    item_schema: "FunctionField | None" = None
    properties: tuple["FunctionField", ...] = ()
    redaction: Literal["none", "partial", "full"] = "none"

    def schema(self) -> dict[str, object]:
        data: dict[str, object] = {
            "name": self.name,
            "type": self.type,
            "description": self.description,
            "required": self.required,
            "redaction": self.redaction,
        }
        if self.default is not None:
            data["default"] = self.default
        if self.enum_values:
            data["enumValues"] = list(self.enum_values)
        if self.min is not None:
            data["min"] = self.min
        if self.max is not None:
            data["max"] = self.max
        if self.examples:
            data["examples"] = list(self.examples)
        if self.item_schema is not None:
            data["itemSchema"] = self.item_schema.schema()
        if self.properties:
            data["properties"] = [field.schema() for field in self.properties]
        return data


@dataclass(frozen=True)
class FunctionObjectSchema:
    fields: tuple[FunctionField, ...]

    @property
    def required(self) -> list[str]:
        return [field.name for field in self.fields if field.required]

    def field_map(self) -> dict[str, FunctionField]:
        return {field.name: field for field in self.fields}

    def schema(self) -> dict[str, object]:
        return {
            "required": self.required,
            "fields": [field.schema() for field in self.fields],
        }


@dataclass(frozen=True)
class FunctionExample:
    label: str
    input: dict[str, object]
    command: str
    expected_output_summary: str

    def schema(self) -> dict[str, object]:
        return {
            "label": self.label,
            "input": self.input,
            "command": self.command,
            "expectedOutputSummary": self.expected_output_summary,
        }


@dataclass(frozen=True)
class CapabilityPricing:
    unit: Literal["run", "result", "page", "second", "minute", "step", "asset", "byte", "unknown"]
    display: str
    estimated_cost_usd: float | None = None
    approval_threshold_usd: float | None = None

    def schema(self) -> dict[str, object]:
        return {
            "unit": self.unit,
            "display": self.display,
            "estimatedCostUsd": self.estimated_cost_usd,
            "approvalThresholdUsd": self.approval_threshold_usd,
        }


@dataclass(frozen=True)
class CapabilityLimit:
    timeout_ms: int
    max_results: int | None = None
    max_cost_usd: float | None = None
    max_bytes: int | None = None
    max_duration_sec: int | None = None

    def schema(self) -> dict[str, object]:
        return {
            "timeoutMs": self.timeout_ms,
            "maxResults": self.max_results,
            "maxCostUsd": self.max_cost_usd,
            "maxBytes": self.max_bytes,
            "maxDurationSec": self.max_duration_sec,
        }


@dataclass(frozen=True)
class AgentCapabilityCatalogEntry:
    id: str
    function_name: str
    vendor: str
    display_name: str
    summary: str
    description: str
    aliases: tuple[str, ...]
    safety: Literal["read", "transform", "generate", "public-action"]
    cost_class: Literal["free", "metered-low", "metered-high", "approval-required"]
    pricing: CapabilityPricing
    input: FunctionObjectSchema
    output: FunctionObjectSchema
    examples: tuple[FunctionExample, ...]
    default_for_function: bool = False
    search_keywords: tuple[str, ...] = ()
    default_limit: CapabilityLimit = field(default_factory=lambda: CapabilityLimit(30000))
    related_capability_ids: tuple[str, ...] = ()

    def contract_schema(self) -> dict[str, object]:
        return {
            "id": self.id,
            "functionName": self.function_name,
            "vendor": self.vendor,
            "displayName": self.display_name,
            "summary": self.summary,
            "description": self.description,
            "aliases": list(self.aliases),
            "safety": self.safety,
            "costClass": self.cost_class,
            "pricing": self.pricing.schema(),
            "input": self.input.schema(),
            "output": self.output.schema(),
            "examples": [example.schema() for example in self.examples],
            "defaultForFunction": self.default_for_function,
            "searchKeywords": list(self.search_keywords),
            "defaultLimit": self.default_limit.schema(),
            "relatedCapabilityIds": list(self.related_capability_ids),
            "helpCommand": f"actl capability help {self.function_name} --vendor {self.vendor}",
        }


def parse_assignments(raw: list[str]) -> dict[str, str]:
    values: dict[str, str] = {}
    for token in raw:
        if "=" not in token:
            raise UsageError(f"expected field=value, got {token!r}")
        key, value = token.split("=", 1)
        key = key.strip()
        if not key:
            raise UsageError(f"empty field name in {token!r}")
        if key in values:
            raise UsageError(f"field {key!r} was provided more than once")
        values[key] = value
    return values


def validate_input(entry: AgentCapabilityCatalogEntry, raw: dict[str, str]) -> dict[str, object]:
    fields = entry.input.field_map()
    unknown = sorted(set(raw) - set(fields))
    if unknown:
        joined = ", ".join(unknown)
        raise UsageError(f"unknown field(s) for {entry.function_name}: {joined}")

    normalized: dict[str, object] = {}
    missing: list[str] = []
    for name, contract_field in fields.items():
        if name in raw:
            normalized[name] = _coerce(contract_field, raw[name])
        elif contract_field.default is not None:
            normalized[name] = contract_field.default
        elif contract_field.required:
            missing.append(name)
    if missing:
        joined = ", ".join(missing)
        raise UsageError(f"missing required field(s) for {entry.function_name}: {joined}")
    return normalized


def redacted_input(entry: AgentCapabilityCatalogEntry, values: dict[str, object]) -> dict[str, object]:
    fields = entry.input.field_map()
    redacted: dict[str, object] = {}
    for name, value in values.items():
        mode = fields[name].redaction
        if mode == "full":
            redacted[name] = "<redacted>"
        elif mode == "partial" and isinstance(value, str):
            redacted[name] = value[:12] + ("..." if len(value) > 12 else "")
        else:
            redacted[name] = value
    return redacted


def request_payload(entry: AgentCapabilityCatalogEntry, values: dict[str, object]) -> dict[str, object]:
    return {
        "capabilityId": entry.id,
        "functionName": entry.function_name,
        "vendor": entry.vendor,
        "input": values,
        "inputRedacted": redacted_input(entry, values),
        "pricing": entry.pricing.schema(),
        "safety": entry.safety,
        "costClass": entry.cost_class,
        "limits": entry.default_limit.schema(),
    }


def payload_json(payload: object) -> str:
    return json.dumps(payload, indent=2, sort_keys=True)


def _coerce(field: FunctionField, value: str) -> object:
    try:
        if field.type in ("string", "asset-ref"):
            coerced: object = value
        elif field.type == "url":
            parsed = urlparse(value)
            if parsed.scheme not in ("http", "https") or not parsed.netloc:
                raise ValueError("must be an http(s) URL")
            coerced = value
        elif field.type == "file":
            if not value:
                raise ValueError("must be a file path")
            coerced = value
        elif field.type == "integer":
            coerced = int(value)
        elif field.type == "number":
            coerced = float(value)
        elif field.type == "boolean":
            lowered = value.lower()
            if lowered in ("1", "true", "yes", "on"):
                coerced = True
            elif lowered in ("0", "false", "no", "off"):
                coerced = False
            else:
                raise ValueError("must be true or false")
        elif field.type == "enum":
            if value not in field.enum_values:
                allowed = ", ".join(field.enum_values)
                raise ValueError(f"must be one of: {allowed}")
            coerced = value
        elif field.type in ("array", "object"):
            coerced = json.loads(value)
        else:
            raise AssertionError(f"unhandled field type {field.type}")
    except (TypeError, ValueError, json.JSONDecodeError) as exc:
        raise UsageError(f"invalid {field.name}: {exc}") from exc

    if isinstance(coerced, (int, float)) and not isinstance(coerced, bool):
        if field.min is not None and coerced < field.min:
            raise UsageError(f"invalid {field.name}: must be >= {field.min}")
        if field.max is not None and coerced > field.max:
            raise UsageError(f"invalid {field.name}: must be <= {field.max}")
    return coerced
