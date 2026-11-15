"use client";

import { createContext, createElement, useContext, type ReactNode } from "react";
import type { CapabilityId } from "@agent/spec";

export type ClientCapabilityRate = { id: CapabilityId; unit: string; billedUsd: number; maxBilledUsd?: number };

const CapabilityRatesContext = createContext<readonly ClientCapabilityRate[]>([]);

export function CapabilityRatesProvider({ rates, children }: {
  rates: readonly ClientCapabilityRate[];
  children: ReactNode;
}) {
  return createElement(CapabilityRatesContext.Provider, { value: rates }, children);
}

export function useCapabilityRates(): readonly ClientCapabilityRate[] {
  return useContext(CapabilityRatesContext);
}
