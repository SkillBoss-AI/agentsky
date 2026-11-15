"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";
import type { ToolRenderCall } from "./tool-render-call";
import type { OpenResourceHandler, ToolManifest } from "./tool-manifest";

export type ToolRendererDensity = "compact" | "comfortable";

export type ToolRendererProps = {
  call: ToolRenderCall;
  density: ToolRendererDensity;
  defaultExpanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
};

export type ToolRendererRegistration = {
  /** Exact public tool name, or `*` for the fallback renderer. */
  name: string;
  render: ComponentType<ToolRendererProps>;
};

type ToolRendererRegistryValue = {
  readOnly: boolean;
  renderers: readonly ToolRendererRegistration[];
  manifests: readonly ToolManifest[];
  onOpenResource?: OpenResourceHandler;
  register: (renderer: ToolRendererRegistration) => () => void;
};

const ToolRendererRegistry = createContext<ToolRendererRegistryValue | null>(null);

/**
 * Optional extension boundary for product modules that own a rich tool result.
 * Callers can add renderers without changing the transport adapter or the
 * shared transcript.
 */
export function ToolRendererProvider({
  children,
  renderers = [],
  manifests = [],
  onOpenResource,
  readOnly = false,
}: {
  children?: ReactNode;
  readOnly?: boolean;
  renderers?: readonly ToolRendererRegistration[];
  manifests?: readonly ToolManifest[];
  onOpenResource?: OpenResourceHandler;
}) {
  const [registered, setRegistered] = useState<readonly ToolRendererRegistration[]>([]);
  const register = useCallback((renderer: ToolRendererRegistration) => {
    setRegistered((current) => [...current, renderer]);
    return () => {
      setRegistered((current) => current.filter((candidate) => candidate !== renderer));
    };
  }, []);
  const value = useMemo(
    () => ({ renderers: [...renderers, ...registered], manifests, readOnly, onOpenResource: readOnly ? undefined : onOpenResource, register }),
    [register, registered, renderers, manifests, onOpenResource, readOnly],
  );
  return <ToolRendererRegistry.Provider value={value}>{children}</ToolRendererRegistry.Provider>;
}

/** Shared transcript rows open resources through the host-owned dock bridge. */
export function useToolResourceOpener(): OpenResourceHandler | undefined {
  return useToolRendererRegistry()?.onOpenResource;
}

/** Colocated registration for a caller that owns one rich tool result. */
export function useRenderTool(renderer: ToolRendererRegistration): void {
  const registry = useToolRendererRegistry();
  const register = registry?.register;
  useEffect(
    () => register?.({ name: renderer.name, render: renderer.render }),
    [register, renderer.name, renderer.render],
  );
}

export function resolveToolRenderer(
  renderers: readonly ToolRendererRegistration[],
  name: string,
): ToolRendererRegistration | null {
  for (let index = renderers.length - 1; index >= 0; index -= 1) {
    const renderer = renderers[index];
    if (renderer?.name === name) return renderer;
  }
  for (let index = renderers.length - 1; index >= 0; index -= 1) {
    const renderer = renderers[index];
    if (renderer?.name === "*") return renderer;
  }
  return null;
}

/** Read the nearest tool renderer registry without merging independent providers. */
export function useToolRendererRegistry(): ToolRendererRegistryValue | null {
  return useContext(ToolRendererRegistry);
}
