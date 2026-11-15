import { emptyState, isActivityItem, resolveManifests, type ReducerState } from "@agent/trace-store";
import type { ToolModule } from "./tool-module";

/**
 * Selected capabilities make a renderer available before its first event;
 * actual historical calls keep the same renderer available after selection
 * changes or when a provider reports a more specific runtime tool name.
 */
export function resolveSessionToolManifests<T extends ToolModule>(
  manifests: readonly T[],
  selectedCapabilities: readonly string[],
  state: ReducerState,
): T[] {
  const names = new Set(selectedCapabilities);
  for (const item of state.items) {
    if (isActivityItem(item) && item.kind === "tool") names.add(item.toolName);
  }
  const selected = new Set(resolveManifests(manifests, [...names]));
  return manifests.filter((manifest) => selected.has(manifest) || (
    manifest.panelRenderer?.relevance(state).show && !manifest.panelRenderer.relevance(emptyState()).show
  ));
}
