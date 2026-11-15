import { describe, expect, it } from "vitest";
import { formatTokens, formatUsd } from "./metric-format";

describe("formatTokens", () => {
  it("writes small counts whole and large ones compact with one decimal", () => {
    expect(formatTokens(0)).toBe("0");
    expect(formatTokens(512)).toBe("512");
    expect(formatTokens(999)).toBe("999");
    expect(formatTokens(1_000)).toBe("1.0k");
    expect(formatTokens(3_400)).toBe("3.4k");
    expect(formatTokens(123_456)).toBe("123.5k");
    expect(formatTokens(1_000_000)).toBe("1.0M");
    expect(formatTokens(1_234_567)).toBe("1.2M");
    expect(formatTokens(25_000_000)).toBe("25.0M");
  });

  it("rounds into the next unit instead of writing 1000.0k", () => {
    expect(formatTokens(999_999)).toBe("1.0M");
  });
});

describe("formatUsd", () => {
  it("scales its precision to the amount", () => {
    expect(formatUsd(0)).toBe("$0");
    expect(formatUsd(0.00001)).toBe("<$0.0001");
    expect(formatUsd(0.00042)).toBe("$0.0004");
    expect(formatUsd(0.07)).toBe("$0.07");
    expect(formatUsd(2.52)).toBe("$2.52");
    expect(formatUsd(12.34)).toBe("$12.3");
    expect(formatUsd(99.95)).toBe("$100.0");
    expect(formatUsd(1234.5)).toBe("$1235");
  });
});
