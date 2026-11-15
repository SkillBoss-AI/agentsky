import { type ManifestRendererProps, type OpenResourceHandler } from "./tool-manifest";
import { type ToolRenderCall } from "./tool-render-call";

export function recordResult(value: unknown): Record<string, unknown> | undefined {
  if (value === undefined) return undefined;
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return { output: value };
}

export function manifestRendererProps(
  call: ToolRenderCall,
  hasPanel: boolean,
  onOpenResource?: OpenResourceHandler,
  readOnly = false,
): ManifestRendererProps {
  return {
    ...(readOnly ? { readOnly: true } : {}),
    toolName: call.name,
    args: call.input,
    result: recordResult(call.status === "error" ? call.error : call.output),
    status:
      call.status === "error" || call.failure
        ? "error"
        : call.status === "complete"
          ? "ok"
          : undefined,
    done: call.status !== "streaming" && call.status !== "executing",
    ...(!readOnly && hasPanel && onOpenResource
      ? {
          onOpenPanel: (invokingControl?: HTMLElement) =>
            onOpenResource({ toolName: call.name, focusCallId: call.id }, invokingControl),
        }
      : {}),
  };
}
