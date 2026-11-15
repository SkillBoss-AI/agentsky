import { describe, expect, it } from "vitest";
import { parseBearer } from "./bearer";

describe("parseBearer", () => {
  it.each([[null, ""], [undefined, ""], ["", ""], ["Bearer ", ""], ["Bearer abc", "abc"], ["Bearer   abc  ", "abc"], ["bearer abc", ""], ["abc", ""], ["Basic abc", ""]] as const)("trimmed reads %j as %j", (header, expected) => {
    expect(parseBearer(header)).toBe(expected);
  });
  it.each([["Bearer abc", "abc"], ["Bearer  abc", " abc"], ["bearer abc", ""]] as const)("exact keeps the value as sent: %j", (header, expected) => {
    expect(parseBearer(header, "exact")).toBe(expected);
  });
  it.each([["Bearer abc", "abc"], ["bearer abc", "abc"], ["BEARER\tabc", "abc"], ["Bearer  abc", "abc"], ["Bearer a b", ""], ["abc", ""]] as const)("single-token reads %j as %j", (header, expected) => {
    expect(parseBearer(header, "single-token")).toBe(expected);
  });
});
