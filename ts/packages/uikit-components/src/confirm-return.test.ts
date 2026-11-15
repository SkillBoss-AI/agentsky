import { describe, expect, it } from "vitest";
import { confirmsOnReturn } from "./dialog";

const press = (overrides: Partial<Parameters<typeof confirmsOnReturn>[0]> = {}) => ({
  key: "Enter", defaultPrevented: false, isComposing: false, keyCode: 13,
  shiftKey: false, metaKey: false, ctrlKey: false, altKey: false, repeat: false, target: null,
  ...overrides,
});

describe("confirmsOnReturn", () => {
  it("confirms on a bare Return", () => {
    expect(confirmsOnReturn(press(), "default")).toBe(true);
  });

  it("never confirms a destructive action", () => {
    expect(confirmsOnReturn(press(), "danger")).toBe(false);
  });

  it("leaves other keys, chords, repeats, input methods and taken presses alone", () => {
    expect(confirmsOnReturn(press({ key: "a" }), "default")).toBe(false);
    expect(confirmsOnReturn(press({ metaKey: true }), "default")).toBe(false);
    expect(confirmsOnReturn(press({ shiftKey: true }), "default")).toBe(false);
    expect(confirmsOnReturn(press({ repeat: true }), "default")).toBe(false);
    expect(confirmsOnReturn(press({ isComposing: true }), "default")).toBe(false);
    expect(confirmsOnReturn(press({ keyCode: 229 }), "default")).toBe(false);
    expect(confirmsOnReturn(press({ defaultPrevented: true }), "default")).toBe(false);
  });
});
