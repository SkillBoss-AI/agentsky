import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DiffCount } from "./diff-count";

const render = (added: number, removed: number) => renderToStaticMarkup(createElement(DiffCount, { added, removed }));

describe("DiffCount", () => {
  it("draws lines added and removed as +N −M", () => {
    const markup = render(12, 3);
    expect(markup).toContain('<span class="text-success-foreground">+12</span>');
    expect(markup).toContain('<span class="text-destructive">−3</span>');
    expect(markup.indexOf("+12")).toBeLessThan(markup.indexOf("−3"));
  });

  it("leaves out a zero side", () => {
    expect(render(5, 0)).not.toContain("−");
    expect(render(0, 7)).not.toContain("+");
    expect(render(0, 0)).toBe('<span data-slot="diff-count" class="inline-flex shrink-0 gap-2 text-meta tabular-nums"></span>');
  });
});
