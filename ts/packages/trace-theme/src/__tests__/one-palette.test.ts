/**
 * The kit paints with the product's surfaces, not a palette of its own.
 *
 * It used to have one: `--ast-tool-canvas/-panel/-surface`, three tokens whose
 * dark values were navy (#071a2b / #0b2237 / #102c43) while the product's dark
 * surfaces are neutral grey. Nothing in the app rendered with them — the trace
 * projection was their only real consumer — so every trace panel in dark mode
 * was a navy block inside a grey product, and no test could see it because the
 * panels were correct against their own palette.
 *
 * This asserts the shape that prevents a fourth palette: every surface token
 * the kit exposes resolves through a surface the product itself paints with.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { TRACE_TOKEN_BRIDGE } from "../host-bridge.js";

const tokensCss = readFileSync(new URL("../tokens.css", import.meta.url), "utf8");

/** The surfaces the product paints with. A kit token may resolve to these. */
const PRODUCT_SURFACES = ["--ast-panel", "--ast-canvas", "--ast-surface"] as const;

/** Which product surface each kit surface role must read. */
const EXPECTED: Record<string, (typeof PRODUCT_SURFACES)[number]> = {
  "--tk-surface": "--ast-panel",
  "--tk-canvas": "--ast-canvas",
  "--tk-inset": "--ast-surface",
  "--tk-page": "--ast-panel",
};

describe("one palette", () => {
  it("defines no surface of its own", () => {
    expect(tokensCss).not.toContain("--ast-tool-");
    expect(JSON.stringify(TRACE_TOKEN_BRIDGE)).not.toContain("--ast-tool-");
  });

  it("reads each surface role from the product surface that plays that role", () => {
    for (const [kitToken, productToken] of Object.entries(EXPECTED)) {
      const value = String(
        (TRACE_TOKEN_BRIDGE as Record<string, string>)[kitToken] ?? ""
      );
      expect(value, `${kitToken} is missing from the bridge`).not.toBe("");
      expect(value, `${kitToken} should read ${productToken}`).toContain(
        `var(${productToken}`
      );
    }
  });

  it("routes every surface token through a product surface, in both themes", () => {
    const surfaceLines = tokensCss
      .split("\n")
      .filter((line) => /--tk-(surface|canvas|inset|page)\s*:/.test(line));

    // Two themes x four roles.
    expect(surfaceLines).toHaveLength(8);
    for (const line of surfaceLines) {
      expect(
        PRODUCT_SURFACES.some((t) => line.includes(`var(${t}`)),
        `not a product surface: ${line.trim()}`
      ).toBe(true);
    }
  });
});
