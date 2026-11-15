import { describe, expect, it } from "vitest";
import { formatList } from "./list-format";

describe("formatList", () => {
  it("joins a list as English reads it", () => {
    expect(formatList([])).toBe("");
    expect(formatList(["Ann"])).toBe("Ann");
    expect(formatList(["Ann", "Bob"])).toBe("Ann and Bob");
    expect(formatList(["Ann", "Bob", "Eve"])).toBe("Ann, Bob, and Eve");
    expect(formatList(["Ann", "Bob", "Eve"], "en", "disjunction")).toBe("Ann, Bob, or Eve");
  });

  it("joins a list as Chinese reads it", () => {
    expect(formatList(["甲", "乙"], "zh")).toBe("甲和乙");
    expect(formatList(["甲", "乙", "丙"], "zh-CN")).toBe("甲、乙和丙");
    expect(formatList(["甲", "乙", "丙"], "zh", "disjunction")).toBe("甲、乙或丙");
  });

  it("leaves out empty words and reads an unknown tag as English", () => {
    expect(formatList(["Ann", "", "Bob"])).toBe("Ann and Bob");
    expect(formatList(["Ann", "Bob"], "not a tag")).toBe("Ann and Bob");
  });
});
