"use client";

import { createContext, createElement, useContext, type ReactNode } from "react";

/** Looks up the reader's language for an English string and fills its `{name}` placeholders. */
export type CopyTranslate = (english: string, values?: Readonly<Record<string, string | number>>) => string;

const fill: CopyTranslate = (english, values) =>
  values ? english.replace(/\{(\w+)\}/g, (match, name: string) => (name in values ? String(values[name]) : match)) : english;

const CopyTranslateContext = createContext<CopyTranslate>(fill);

/** Gives shared components drawn inside an app (the panel's tabs, a transcript's tool steps) that app's translate
 *  function, so their words follow the page's language without each one taking a prop. Without it they stay English. */
export function CopyTranslateProvider({ translate, children }: { translate: CopyTranslate; children: ReactNode }) {
  return createElement(CopyTranslateContext.Provider, { value: translate }, children);
}

/** The translate function of the nearest {@link CopyTranslateProvider}, or English with its placeholders filled. */
export function useCopyTranslate(): CopyTranslate {
  return useContext(CopyTranslateContext);
}
