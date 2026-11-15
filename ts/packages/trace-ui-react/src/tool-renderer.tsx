"use client";

import { cn } from "@uikit/components/utils";
import { effectiveRenderTarget, resolveManifest } from "./tool-manifest";
import {
  resolveToolRenderer,
  useToolRendererRegistry,
  type ToolRendererDensity,
  type ToolRendererRegistration,
} from "./tool-renderer-registry";
import { coalesceConsecutiveToolCalls } from "./tool-render-call-coalescing";
import { type ToolRenderCall } from "./tool-render-call";
import { manifestRendererProps } from "./manifest-tool-props";
import { DefaultToolRenderer, CommandRenderer } from "./command-tool-renderer";
import { ReadRenderer } from "./read-tool-renderer";
import {
  SearchRenderer,
  FileChangeRenderer,
  TodoRenderer,
  MethodRenderer,
} from "./builtin-tool-renderers";

export const BUILTIN_RENDERERS: readonly ToolRendererRegistration[] = [
  { name: "terminal", render: CommandRenderer },
  { name: "skill", render: MethodRenderer },
  { name: "process", render: CommandRenderer },
  { name: "read", render: ReadRenderer },
  { name: "search", render: SearchRenderer },

  { name: "glob", render: SearchRenderer },
  { name: "grep", render: SearchRenderer },
  { name: "edit", render: FileChangeRenderer },
  { name: "write", render: FileChangeRenderer },
  { name: "todo", render: TodoRenderer },
  { name: "*", render: DefaultToolRenderer },
];

export function ToolCallRenderer({
  call,
  density = "compact",
  defaultExpanded = false,
  onExpandedChange,
}: {
  call: ToolRenderCall;
  density?: ToolRendererDensity;
  defaultExpanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
}) {
  const registry = useToolRendererRegistry();
  const manifest = resolveManifest(registry?.manifests ?? [], call.name, call.input);
  if (manifest?.inlineRenderer && effectiveRenderTarget(manifest) !== "panel") {
    const ManifestInline = manifest.inlineRenderer.Component;
    return (
      <ManifestInline
        {...manifestRendererProps(
          call,
          manifest.panelRenderer !== undefined,
          registry?.onOpenResource,
          registry?.readOnly,
        )}
      />
    );
  }
  const renderer = resolveToolRenderer(
    [...BUILTIN_RENDERERS, ...(registry?.renderers ?? [])],
    call.name,
  );
  if (!renderer) return null;
  const Renderer = renderer.render;
  return (
    <Renderer
      call={call}
      density={density}
      defaultExpanded={defaultExpanded}
      onExpandedChange={onExpandedChange}
    />
  );
}

export function ToolCallList({
  calls,
  density = "compact",
  defaultExpanded = false,
  onExpandedChange,
  className,
}: {
  calls: readonly ToolRenderCall[];
  density?: ToolRendererDensity;
  defaultExpanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
  className?: string;
}) {
  if (calls.length === 0) return null;
  const visibleCalls = coalesceConsecutiveToolCalls(calls);
  return (
    <div
      translate="no"
      data-tool-call-list="true"
      className={cn("min-w-0 max-w-full shrink-0 space-y-0.5 overflow-hidden", className)}
    >
      {visibleCalls.map((call) => (
        <ToolCallRenderer
          key={call.id}
          call={call}
          density={density}
          defaultExpanded={defaultExpanded}
          onExpandedChange={onExpandedChange}
        />
      ))}
    </div>
  );
}
