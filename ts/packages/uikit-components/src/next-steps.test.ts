import { describe, expect, it } from "vitest";
import { NEXT_STEP_LABEL_MAX, nextStepButtons, nextStepLabel, nextSteps } from "./next-steps";

describe("a reply that ends with a next-steps list", () => {
  it("offers the first two items of an English list under a heading", () => {
    const reply = "I fixed the failing test.\n\n## Next steps\n\n1. Run the full suite on CI\n2. Open a pull request\n3. Ask for a review";
    expect(nextSteps(reply)).toEqual([
      { label: "Run the full suite on CI", message: "Run the full suite on CI" },
      { label: "Open a pull request", message: "Open a pull request" },
    ]);
  });

  it("reads a bold lead line with a colon, bullets and inline markdown", () => {
    const reply = "Done.\n\n**Suggested next steps:**\n- Deploy `web` to **staging**\n- Check the [dashboard](https://example.com).";
    expect(nextSteps(reply).map((step) => step.message)).toEqual(["Deploy web to staging", "Check the dashboard"]);
  });

  it("reads a single next step", () => {
    expect(nextSteps("All set.\n\nNext step:\n- Merge the branch")).toEqual([{ label: "Merge the branch", message: "Merge the branch" }]);
  });

  it("joins an item's wrapped lines and leaves out its sub-bullets", () => {
    const reply = "Next steps:\n1. Rename the config key\n   across both apps\n   - web\n   - Mac\n2. Ship it";
    expect(nextSteps(reply).map((step) => step.message)).toEqual(["Rename the config key across both apps", "Ship it"]);
  });

  it("still reads the list when a closing question follows it", () => {
    const reply = "Next steps:\n1. Add the index\n2. Backfill the column\n\nShould I start with the first one?";
    expect(nextSteps(reply).map((step) => step.message)).toEqual(["Add the index", "Backfill the column"]);
  });

  it("reads Chinese lead lines and list markers", () => {
    expect(nextSteps("已完成修复。\n\n### 下一步\n1. 运行完整测试\n2. 提交合并请求").map((step) => step.message)).toEqual(["运行完整测试", "提交合并请求"]);
    expect(nextSteps("搞定了。\n\n后续建议：\n- 更新文档。\n- 通知团队").map((step) => step.message)).toEqual(["更新文档", "通知团队"]);
    expect(nextSteps("改好了。\n\n接下来可以：\n1、部署到预发环境").map((step) => step.message)).toEqual(["部署到预发环境"]);
  });
});

describe("a reply that ends with an offer to act", () => {
  it("answers an English offer with yes, from the person's side", () => {
    expect(nextSteps("The build passes now. Want me to open a pull request for your branch?")).toEqual([
      { label: "Open a pull request for my branch", message: "Yes, open a pull request for my branch" },
    ]);
    expect(nextSteps("Tests pass.\n\nShould I deploy it to staging?")[0]?.message).toBe("Yes, deploy it to staging");
    expect(nextSteps("Would you like me to send you the report?")[0]?.message).toBe("Yes, send me the report");
    expect(nextSteps("Do you want me to **clean up** the old branches?")[0]?.message).toBe("Yes, clean up the old branches");
  });

  it("answers a Chinese offer in Chinese", () => {
    expect(nextSteps("修好了。要我顺便更新文档吗？")).toEqual([{ label: "顺便更新文档", message: "好的，顺便更新文档" }]);
    expect(nextSteps("测试都通过了。\n\n需要我帮你提交代码吗？")[0]?.message).toBe("好的，帮我提交代码");
    expect(nextSteps("要不要我把它部署到预发环境？")[0]?.message).toBe("好的，把它部署到预发环境");
  });

  it("offers nothing for a question that is not an offer, or offers a choice", () => {
    expect(nextSteps("Which database are you using?")).toEqual([]);
    expect(nextSteps("Should I use Postgres or SQLite?")).toEqual([]);
    expect(nextSteps("要我用 Postgres 还是 SQLite？")).toEqual([]);
    expect(nextSteps("你想用哪个数据库？")).toEqual([]);
  });

  it("reads only the reply's last line", () => {
    expect(nextSteps("Want me to fix the tests? I already did.\n\nEverything is green.")).toEqual([]);
  });
});

describe("a reply that asks the person to choose", () => {
  it("offers each numbered option under a Chinese question, sending its number and name", () => {
    const reply = "报告有两种发法，你选哪种？\n\n1. **公开链接**：任何人都能打开\n2. **只给团队**：需要登录\n3. 先不发";
    expect(nextSteps(reply)).toEqual([
      { label: "公开链接", message: "1. 公开链接" },
      { label: "只给团队", message: "2. 只给团队" },
      { label: "先不发", message: "3. 先不发" },
    ]);
    expect(nextStepButtons(reply).map((button) => button.kind)).toEqual(["send", "send", "send"]);
  });

  it("reads an English which-lead and a closing pick question", () => {
    expect(nextSteps("Which should I fix first:\n1. The login bug — users are locked out\n2. The slow page").map((step) => step.message))
      .toEqual(["1. The login bug", "2. The slow page"]);
    expect(nextSteps("There are two ways to do it.\n1. Rewrite the parser\n2. Patch the regex\n\nWhich do you prefer?").map((step) => step.label))
      .toEqual(["Rewrite the parser", "Patch the regex"]);
  });

  it("offers nothing for findings followed by an offer, a single option, or too many options", () => {
    expect(nextSteps("I found three problems:\n1. a typo\n2. a dead link\n3. a slow query\n\nWant me to fix them?")).toEqual([{ label: "Fix them", message: "Yes, fix them" }]);
    expect(nextSteps("Which one?\n1. Only this")).toEqual([]);
    expect(nextSteps(`Pick one:\n${[1, 2, 3, 4, 5, 6].map((n) => `${n}. option ${n}`).join("\n")}`)).toEqual([]);
    expect(nextSteps("Results:\n1. passed\n2. failed")).toEqual([]);
  });
});

describe("what is not a next step", () => {
  it("offers nothing for a plain reply", () => {
    expect(nextSteps("")).toEqual([]);
    expect(nextSteps("I renamed the function and updated its callers.")).toEqual([]);
  });

  it("offers nothing for a list in the middle of the reply", () => {
    const reply = "Next steps:\n1. Run the tests\n2. Deploy\n\nI did both already, and everything passed.";
    expect(nextSteps(reply)).toEqual([]);
  });

  it("offers nothing for a list without a next-steps lead", () => {
    expect(nextSteps("I changed:\n- the parser\n- the tests")).toEqual([]);
    expect(nextSteps("Next steps for the team were discussed. Summary:\n- ship it")).toEqual([]);
    expect(nextSteps("接下来我修了解析器。\n- 解析器\n- 测试")).toEqual([]);
  });

  it("offers nothing from inside a code block", () => {
    expect(nextSteps("Here is the script:\n\n```md\nNext steps:\n1. Run it\n```")).toEqual([]);
    expect(nextSteps("```\nWant me to run it?\n```")).toEqual([]);
    expect(nextSteps("Here:\n```\nNext steps:\n- x\n")).toEqual([]);
  });

  it("reads the prose after the last code block", () => {
    const reply = "```sh\nnpm test\n```\n\nNext steps:\n- Commit the fix";
    expect(nextSteps(reply).map((step) => step.message)).toEqual(["Commit the fix"]);
  });
});

describe("the buttons and their labels", () => {
  it("makes two suggestions two sends", () => {
    const buttons = nextStepButtons("Next steps:\n- Add tests\n- Update docs");
    expect(buttons.map((button) => button.kind)).toEqual(["send", "send"]);
  });

  it("makes one suggestion a send and a new chat with the same message", () => {
    expect(nextStepButtons("Should I add tests?")).toEqual([
      { kind: "send", label: "Add tests", message: "Yes, add tests" },
      { kind: "new-chat", label: "Add tests", message: "Yes, add tests" },
    ]);
  });

  it("offers no buttons when there is nothing to suggest", () => {
    expect(nextStepButtons("Done.")).toEqual([]);
  });

  it("cuts a long label with an ellipsis and keeps the whole message", () => {
    const long = "Refactor the session store so that every reader goes through one cache";
    const [step] = nextSteps(`Next steps:\n- ${long}`);
    expect(step?.message).toBe(long);
    expect(step?.label.endsWith("…")).toBe(true);
    expect(step!.label.length).toBeLessThanOrEqual(NEXT_STEP_LABEL_MAX);
  });

  it("counts a CJK character as two", () => {
    const label = nextStepLabel("把所有的会话存储重构成只经过一个缓存层的读取方式并补上测试");
    expect(label.endsWith("…")).toBe(true);
    expect([...label].length).toBeLessThanOrEqual(NEXT_STEP_LABEL_MAX / 2);
    expect(nextStepLabel("运行测试")).toBe("运行测试");
  });
});
