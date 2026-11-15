/**
 * E25 — Every icon-only button has a tooltip (data-tooltip attribute).
 * E26 — New chat keeps the composer primary; optional below-card content follows it.
 *
 * Static source analysis over desktop/ui/src/**\/*.mjs.
 *
 * @see docs/code-review-rules/rules.md E25, E26
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const UI_SRC = join(__dirname, "..", "ui", "src");

function collectMjs(dir) {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory() && !entry.name.startsWith(".") && entry.name !== "node_modules") {
      files.push(...collectMjs(full));
    } else if (entry.isFile() && entry.name.endsWith(".mjs")) {
      files.push(full);
    }
  }
  return files;
}

function stripComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/[^\n]*/g, "");
}

describe("E25 — icon-only buttons have data-tooltip", () => {
  /**
   * A button is "icon-only" when its tag ends without any text literal before
   * the closing `>` AND it contains an `<${Icon}` child with no adjacent text.
   * We detect the simpler signal: a button tag that has `class="ui-button composer-send"`
   * or `class="composer-icon"` or `class="new-chat-settings"` — the
   * established icon-button classes — and verify it has `data-tooltip`.
   *
   * Expanding to all button patterns would produce too many false positives
   * from buttons that have visible labels; we stay targeted to the classes
   * the codebase actually uses for icon-only controls.
   */
  const ICON_BTN_CLASSES = [
    "composer-send",
    "composer-icon",
    "new-chat-settings",
    "icon-btn",
  ];

  it("every known icon-button class carries data-tooltip", () => {
    const files = collectMjs(UI_SRC);
    const violations = [];
    for (const file of files) {
      const src = stripComments(readFileSync(file, "utf8"));
      // Find button tags that use an icon-button class but lack data-tooltip
      for (const cls of ICON_BTN_CLASSES) {
        // Match opening button tags that contain the class but not data-tooltip
        const re = new RegExp(`<button[^>]*class=["'\`][^"'\`]*\\b${cls}\\b[^"'\`]*["'\`][^>]*>`, "g");
        let m;
        while ((m = re.exec(src)) !== null) {
          if (!m[0].includes("data-tooltip")) {
            const line = src.slice(0, m.index).split("\n").length;
            violations.push({ file: file.replace(UI_SRC + "/", ""), line, cls, tag: m[0].slice(0, 120) });
          }
        }
      }
    }
    assert.deepEqual(violations, [],
      `Icon-only buttons missing data-tooltip:\n${violations.map(v => `  ${v.file}:${v.line} (class=${v.cls})\n  ${v.tag}`).join("\n")}`);
  });
});

describe("E26 — New-chat layout contract", () => {
  it("calm layout: composer remains without a duplicate Market entry", () => {
    const src = readFileSync(join(UI_SRC, "composer.mjs"), "utf8");
    const calmStart = src.indexOf("if (calm) {");
    const calmEnd = src.indexOf('class=${`pane-solid new-chat ', calmStart);
    assert.ok(calmStart !== -1 && calmEnd > calmStart, "calm new-chat layout not found");
    const calm = src.slice(calmStart, calmEnd);
    assert.ok(calm.includes('class="new-chat-composer"'), "calm new chat must retain its composer");
    assert.ok(calm.includes("${composer}"), "calm new chat must render the composer");
    assert.doesNotMatch(calm, /new-chat-top|data-market-strip|\$\{market\}/,
      "calm new chat must not repeat the global Market entry");

    const app = readFileSync(join(UI_SRC, "app.mjs"), "utf8");
    const newChatStart = app.indexOf("const newChatView =");
    const newChatEnd = app.indexOf("const setNewDraft =", newChatStart);
    assert.ok(newChatStart !== -1 && newChatEnd > newChatStart, "new-chat entry not found");
    const newChat = app.slice(newChatStart, newChatEnd);
    assert.doesNotMatch(newChat, /\bmarket=/, "new-chat entry must not supply an embedded Market promo");
  });

  it("non-calm layout: below-card section appears after the inner section", () => {
    const src = readFileSync(join(UI_SRC, "composer.mjs"), "utf8");
    const innerIdx = src.indexOf("new-chat-inner");
    const marketIdx = src.indexOf("new-chat-market");
    assert.ok(innerIdx !== -1, "new-chat-inner not found in composer.mjs");
    assert.ok(marketIdx !== -1, "new-chat-market not found in composer.mjs");
    assert.ok(innerIdx < marketIdx,
      `Expected new-chat-inner before new-chat-market (found at ${innerIdx} vs ${marketIdx})`);
  });
});
