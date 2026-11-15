// Muse (Meta) keeps conversations in the cloud; its "Download your agent data" export is a zip whose
// "Conversation with Muse AI_<date>.txt" is one long transcript of "[YYYY-MM-DD HH:MM:SS] You: …" /
// "[…] Muse AI: …" lines (continuation lines belong to the line above). This turns it into trace/v1
// sessions, split wherever the conversation pauses, so the normal scan → scrub → draft flow can take them.

import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { FORMAT } from "./normalize.mjs";

const LINE = /^\[(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})\] (You|Muse AI|[^:\]]{1,40}): ?(.*)$/;
const WIDGET = /^\[\[hatch_widget:[^\]]*\]\]$/;
/** Topics that are about the person's private life rather than work: such sessions are never uploaded. Broad on purpose:
 *  a Muse chat is a personal assistant, so a false positive only keeps a session at home. */
const SENSITIVE = /\b(health|medical|doctor|clinic|hospital|diagnos|symptom|physical exam|blood test|therapy|therapist|medication|prescription|pregnan|fertility|mental health|depress|anxiety|relationship|dating|boyfriend|girlfriend|husband|wife|divorce|father|mother|dad|mom|parents?|family|baby|child(ren)?|kids?|salary|paystub|bank account|bank|loan|mortgage|invest\w*|robinhood|interest rate|ssn|passport|\d+ \w+ (rd|road|st|street|ave|avenue|dr|drive|ln|lane|ct|blvd))\b|体检|查体|医生|医院|看病|吃药|健康|父亲|母亲|爸|妈|家人|孩子|儿子|女儿|恋爱|约会|感情|男朋友|女朋友|老公|老婆|结婚|离婚|工资|存款|理财|利率|贷款|股票|摔/i;

/** The transcript text from an export zip, a folder it was unpacked into, or the .txt itself. */
export function readMuseTranscript(input) {
  const st = fs.statSync(input);
  if (st.isDirectory()) {
    const f = fs.readdirSync(input).find((n) => /^Conversation with Muse.*\.txt$/i.test(n));
    if (!f) throw new Error(`no "Conversation with Muse …txt" in ${input}`);
    return fs.readFileSync(path.join(input, f), "utf8");
  }
  if (input.endsWith(".zip")) {
    const list = execFileSync("unzip", ["-Z1", input], { encoding: "utf8" }).split("\n");
    const f = list.find((n) => /(^|\/)Conversation with Muse.*\.txt$/i.test(n));
    if (!f) throw new Error(`no "Conversation with Muse …txt" in ${input}`);
    return execFileSync("unzip", ["-p", input, f], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  }
  return fs.readFileSync(input, "utf8");
}

/** Parse the transcript into messages with timestamps. Widget placeholders are dropped. */
export function parseMuseTranscript(raw) {
  const out = [];
  for (const line of raw.split(/\r?\n/)) {
    const m = LINE.exec(line);
    if (m) {
      const [, d, t, who, rest] = m;
      out.push({ at: `${d}T${t}Z`, role: who === "You" ? "user" : "assistant", text: rest });
    } else if (out.length && !WIDGET.test(line.trim())) {
      out[out.length - 1].text += `\n${line}`;
    }
  }
  for (const m of out) m.text = m.text.split("\n").filter((l) => !WIDGET.test(l.trim())).join("\n").trim();
  return out.filter((m) => m.text);
}

/** Split into sessions wherever nothing was said for `gapMinutes`; each becomes one trace/v1 object. */
export function museSessions(raw, { gapMinutes = 120 } = {}) {
  const msgs = parseMuseTranscript(raw);
  const groups = [];
  for (const m of msgs) {
    const last = groups.at(-1)?.at(-1);
    if (!last || Date.parse(m.at) - Date.parse(last.at) > gapMinutes * 60_000) groups.push([m]);
    else groups.at(-1).push(m);
  }
  return groups
    .filter((g) => g.some((m) => m.role === "user"))
    .map((g) => {
      const firstUser = g.find((m) => m.role === "user");
      const id = createHash("sha256").update(`muse:${g[0].at}:${firstUser.text.slice(0, 200)}`).digest("hex").slice(0, 16);
      const all = g.map((m) => m.text).join("\n");
      return {
        format: FORMAT, harness: "muse", model: "muse", session_id: `muse-${id}`, title: firstUser.text.split("\n")[0].slice(0, 120),
        started_at: g[0].at, ended_at: g.at(-1).at, cwd: "", source: "muse-export",
        sensitive: SENSITIVE.test(all),
        messages: g.map((m) => ({ role: m.role, text: m.text, at: m.at })),
      };
    });
}

/** Write each session as <dir>/muse-<id>.json (idempotent: same conversation, same file). */
export function writeMuseSessions(sessions, dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  let written = 0;
  for (const s of sessions) {
    const p = path.join(dir, `${s.session_id}.json`);
    const body = JSON.stringify(s);
    if (fs.existsSync(p) && fs.readFileSync(p, "utf8") === body) continue;
    fs.writeFileSync(p, body, { mode: 0o600 });
    written++;
  }
  return written;
}
