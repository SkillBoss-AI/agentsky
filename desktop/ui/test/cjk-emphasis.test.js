"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

test("bold that ends or starts on full-width punctuation next to Chinese renders as bold, not asterisks", async () => {
  const { fixCjkEmphasis } = await import(pathToFileURL(path.join(__dirname, "..", "src", "cjk-emphasis.mjs")).href);
  const { marked } = await import("marked");
  const html = (text) => marked.parseInline(fixCjkEmphasis(text));
  assert.equal(html("**推荐人：**是一个人"), "<strong>推荐人</strong>：是一个人");
  assert.equal(html("**结论。**下一段"), "<strong>结论</strong>。下一段");
  assert.equal(html("普通 **粗体** 文本"), "普通 <strong>粗体</strong> 文本");
  assert.equal(html("**Note:** fine"), "<strong>Note:</strong> fine");
  assert.equal(html("`**代码：**不改`"), "<code>**代码：**不改</code>");
  assert.doesNotMatch(marked.parseInline(fixCjkEmphasis("是**（注）重要**的")), /\*\*/);
});
