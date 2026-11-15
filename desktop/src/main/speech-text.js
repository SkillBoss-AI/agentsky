"use strict";

/** Names the person says to their agents that a general recogniser would spell wrong (the helper keeps the same list). */
const BUILT_IN_WORDS = ["AgentSky", "Claude", "Claude Code", "Codex", "Cursor", "Hermes", "GitHub", "PR", "API", "MCP", "Tycoon", "SkillBoss"];

const cjk = (ch) => /[　-鿿＀-￯]/u.test(ch);

/** Two runs of a take's text: Chinese and Japanese run on without a space, other scripts get one. */
function joinText(a, b) {
  if (!a) return b;
  if (!b) return a;
  if (cjk(a.at(-1)) || cjk(b[0])) return a + b;
  return `${a} ${b}`;
}

/** The person's vocabulary from Settings, one word or name per line, without blanks or repeats. */
function parseVocabulary(text) {
  const seen = new Set();
  const words = [];
  for (const line of String(text ?? "").split(/[\n,，]/u)) {
    const word = line.trim().slice(0, 60);
    if (!word || seen.has(word.toLowerCase())) continue;
    seen.add(word.toLowerCase());
    words.push(word);
  }
  return words.slice(0, 200);
}

const escape = (part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Spells the person's words the way they wrote them. A local model has no list
 * of words to listen for, but it hears them: "agent sky", "Agent-Sky" and
 * "agentsky" all become "AgentSky", "github" becomes "GitHub". Only Latin-script
 * words are matched, and only as whole words.
 */
function applyVocabulary(text, words = []) {
  let out = String(text ?? "");
  const terms = [...new Set([...words, ...BUILT_IN_WORDS])].filter((word) => /[A-Za-z]/.test(word) && word.length >= 2);
  // Longer terms first, so "Claude Code" wins over "Claude".
  terms.sort((a, b) => b.length - a.length);
  for (const term of terms) {
    const parts = term.split(/[\s\-_]+|(?<=[a-z])(?=[A-Z])/u).filter(Boolean);
    // A plain capitalised word ("Cursor") is also an ordinary word; leave its spelling to the model.
    if (parts.length === 1 && /^[A-Z][a-z]+$/u.test(term)) continue;
    const pattern = new RegExp(`(?<![A-Za-z0-9])${parts.map(escape).join("[\\s\\-_]*")}(?![A-Za-z0-9])`, "giu");
    out = out.replace(pattern, term);
  }
  return out;
}

module.exports = { BUILT_IN_WORDS, joinText, parseVocabulary, applyVocabulary };
