import { describe, expect, it } from "vitest";
import { fixCjkEmphasis, preprocessResponseMarkdown } from "../response-markdown-plugins";

describe("bold next to full-width punctuation in Chinese replies", () => {
  it("moves the punctuation outside the markers so it parses as bold", () => {
    expect(fixCjkEmphasis("**推荐人：**是一个人")).toBe("**推荐人**：是一个人");
    expect(preprocessResponseMarkdown("**结论。**下一段")).toBe("**结论**。下一段");
  });
  it("leaves ordinary bold, English and code alone", () => {
    expect(fixCjkEmphasis("普通 **粗体** 文本")).toBe("普通 **粗体** 文本");
    expect(fixCjkEmphasis("**Note:** fine")).toBe("**Note:** fine");
    expect(fixCjkEmphasis("`**代码：**不改`")).toBe("`**代码：**不改`");
  });
});
