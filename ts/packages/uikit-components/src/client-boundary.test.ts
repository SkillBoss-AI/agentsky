import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const CLIENT_ONLY = [
  "Component", "PureComponent", "createContext", "useActionState", "useContext", "useDeferredValue", "useEffect",
  "useEffectEvent", "useImperativeHandle", "useInsertionEffect", "useLayoutEffect", "useOptimistic", "useReducer",
  "useRef", "useState", "useSyncExternalStore", "useTransition",
];
const src = import.meta.dirname;
const sources = readdirSync(src, { recursive: true, encoding: "utf8" })
  .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file));

function clientOnlyNames(code: string): string[] {
  const imported = [...code.matchAll(/import\s+(?!type\b)([^;]*?)\s+from\s+["']react["']/g)]
    .flatMap(([, clause]) => (clause.match(/\{([^}]*)\}/)?.[1] ?? "").split(","))
    .map((name) => name.trim())
    .filter((name) => !name.startsWith("type "))
    .map((name) => name.split(/\s+as\s+/)[0]!);
  const namespaced = [...code.matchAll(/\bReact\.(\w+)\s*[(<]/g)].map(([, name]) => name!);
  return [...new Set([...imported, ...namespaced])].filter((name) => CLIENT_ONLY.includes(name));
}

function declaresClient(code: string): boolean {
  return /^\s*(?:(?:\/\/[^\n]*|\/\*[\s\S]*?\*\/)\s*)*["']use client["']/.test(code);
}

describe("the kit builds inside a server-rendered app", () => {
  it("finds the kit's sources", () => {
    expect(sources.length).toBeGreaterThan(50);
  });

  it("reads client-only React names from named, aliased and namespaced use, and no type import", () => {
    expect(clientOnlyNames('import { useMemo, useRef as r, type Ref } from "react";')).toEqual(["useRef"]);
    expect(clientOnlyNames('import * as React from "react";\nconst C = React.createContext(null);')).toEqual(["createContext"]);
    expect(clientOnlyNames('import type { Component } from "react";\nimport { createContext } from "modern-screenshot";')).toEqual([]);
  });

  it("accepts the directive only as the file's first statement", () => {
    expect(declaresClient('// note\n"use client";\nimport { useRef } from "react";')).toBe(true);
    expect(declaresClient('import { useRef } from "react";\n"use client";')).toBe(false);
  });

  it("marks every file that uses a client-only React API as a client module", () => {
    const unmarked = sources
      .map((file) => ({ file, code: readFileSync(join(src, file), "utf8") }))
      .filter(({ code }) => clientOnlyNames(code).length > 0 && !declaresClient(code))
      .map(({ file, code }) => `${file}: ${clientOnlyNames(code).join(", ")}`);
    expect(unmarked).toEqual([]);
  });
});
