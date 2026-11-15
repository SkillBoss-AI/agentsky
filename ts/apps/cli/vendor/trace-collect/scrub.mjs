// PII / secret scrubbing for agent traces. Pure, deterministic, no deps.
// Same code runs in the local skill (before upload) and on the server (web uploads).

const SECRET_PATTERNS = [
  /sk-ant-[A-Za-z0-9_\-]{20,}/g,
  /sk-(?:proj-|live-|test-)?[A-Za-z0-9_\-]{20,}/g,
  /(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{20,}(?:\.[A-Za-z0-9_\-]+){0,2}/g,
  /github_pat_[A-Za-z0-9_]{30,}/g,
  /AKIA[0-9A-Z]{16}/g,
  /xox[abprs]-[A-Za-z0-9\-]{10,}/g,
  /AIza[0-9A-Za-z_\-]{35}/g,
  /tm_[A-Za-z0-9_\-]{24,}/g,
  /re_[A-Za-z0-9]{20,}/g,
  /(?:pk|sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}/g,
  /whsec_[A-Za-z0-9]{20,}/g,
  /ya29\.[A-Za-z0-9_\-]{30,}/g,
  /eyJ[A-Za-z0-9_\-]{10,}\.eyJ[A-Za-z0-9_\-]*(?:\.[A-Za-z0-9_\-]*)?/g, // JWT, also when cut off
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\b(?:Bearer|Basic)\s+[A-Za-z0-9_\-\.=+/]{16,}/g,
];
// Not \b: it fails after "_", so prefixed names (linq_api_key=, MY_PASSWORD=) passed through.
const KV_SECRET = /(?<![A-Za-z0-9])((?:api[_-]?key|secret[_-]?key|access[_-]?token|refresh[_-]?token|auth[_-]?token|client[_-]?secret|private[_-]?key|password|passwd|pwd|token|secret)\s*[:=]\s*["']?)(?![$<{]|process\.env\b|os\.environ\b|[^\s"',;]*[(\[])([^\s"',;]{8,})/gi;
const URL_SECRET = /([?&](?:token|key|sig|signature|access_token|api_key|apikey|auth|secret|password)=)[^&\s"']+/gi;
// Env dumps and config: LINQ_API_KEY=…, PGPASSWORD=…, SESSION_COOKIE: "…". A $VAR, <placeholder>, {template}, env lookup or call stays.
const ENV_SECRET = /(?<![A-Za-z0-9_])((?:[A-Z0-9]+_)*[A-Z0-9]*(?:KEY|SECRET|TOKEN|PASSWORD|PASSWD|PASS|PWD|CREDENTIALS?|DSN|COOKIE|AUTH)(?:_[A-Z0-9]+)*[ \t]*[:=][ \t]*["']?)(?![$<{]|process\.env\b|os\.environ\b|[^\s"',;]*[(\[])((?<=")[^"\r\n]{6,}(?=")|(?<=')[^'\r\n]{6,}(?=')|[^\s"',;]{6,})/g;
// "client_secret": "…", 'apiKey': '…', also JSON escaped inside a string (\"token\": \"…\"). Object keys use SECRET_FIELD in scrub().
const SECRET_NAME = String.raw`[A-Za-z0-9_\-]*(?:api[_-]?key|access[_-]?key|private[_-]?key|secret|token|password|passwd|pwd|credentials?|dsn|cookie|authorization)[A-Za-z0-9_\-]*|auth`;
const SECRET_FIELD = new RegExp(`^(?:${SECRET_NAME})$`, "i");
const JSON_SECRET = new RegExp(String.raw`((\\?["'])(?:${SECRET_NAME})\2\s*:\s*(\\?["']))(?![$<{])((?:(?!\3)[^\r\n]){6,}?)(?=\3)`, "gi");
// scheme://user:password@host — only the password goes. Brackets, backslashes and whitespace never occur unencoded in
// userinfo, which keeps regex source ([^:]+:[^@]+@), escaped "\n@router.post" and "localhost:8000\n…@" out.
const URL_CRED = /\b((?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|rediss?|amqps?|https?|ftps?|sftp|smtps?)(?:\+[a-z0-9]+)?:\/\/[^\s:/@"'<>\[\]\\(){}|^`]*:)(?![$<{])([^\s/@"'<>\[\]\\(){}|^`]+)(?=@)/gi;
const ENV_PHONE = /((?<![A-Za-z0-9])[A-Za-z0-9_]*phone[A-Za-z0-9_]*\\?["']?[ \t]*[:=][ \t]*\\?["']?)(\+?\d(?:[ ().-]*\d){6,})(?!\w)/gi;
const E164 = /(?<![\w+./-])\+[1-9]\d{9,14}(?![\w-]|\.\d)/g;
// Mainland mobile without separators; ids like call_1381… and hashes have word characters around them.
const CN_MOBILE = /(?<![\w.+-])1[3-9]\d{9}(?![\w-]|\.\w)/g;
// North American number without separators ("2 4155550199"). Area and exchange never start with 0 or 1, which keeps
// current Unix timestamps (17…) and longer ids out.
// The last digits of a card, account or phone ("ending in 7781", "尾号 1120", "Visa 1677") identify it alongside a name.
const LAST_DIGITS = /((?:ending in|ends in|ending with|last (?:four|4)(?: digits)?|尾号|末尾|后四位)[:：]?[ \t]*(?:[•*·xX]{1,4}[ \t]*)?|\b(?:Visa|Mastercard|MasterCard|Amex|AmEx|American Express|Discover|Rho|Chase|Brex|Ramp|Mercury)[ \t]+(?:card[ \t]+)?(?:[•*·xX]{1,4}[ \t]*)?)\d{2,4}(?!\d)/g;
const US_PHONE = /(?<![\w.+\/-])[2-9]\d{2}[2-9]\d{6}(?![\w-]|\.\w)/g;
const EMAIL = /[A-Za-z0-9._%+\-*]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}/g;
const SOCIAL = /((?:linkedin\.com\/in|x\.com|twitter\.com|instagram\.com|facebook\.com|tiktok\.com\/@|xiaohongshu\.com\/user\/profile|t\.me)\/)@?[A-Za-z0-9._\-]{2,}/gi;
const PHONE = /(?<![\d\w./-])(?:\+?\d{1,3}[\s.-]?)?(?:\(\d{2,4}\)[\s.-]?)?\d{3,4}[\s.-]\d{3,4}(?:[\s.-]\d{2,4})?(?![\d\w])/g;
const IPV4 = /\b(?!127\.0\.0\.1\b|0\.0\.0\.0\b)(?:\d{1,3}\.){3}\d{1,3}\b/g;
const SSN = /\b\d{3}-\d{2}-\d{4}\b/g;
const CARD = /\b(?:\d[ -]?){13,19}\b/g;
const HOME = /(\/(?:Users|home)\/)([A-Za-z0-9._\-]+)/g;
const WINHOME = /([A-Za-z]:\\Users\\)([A-Za-z0-9._\-]+)/g;
const BASE64 = /(?:[A-Za-z0-9+/]{4}){60,}={0,2}/g;
const LONGHEX = /\b[a-f0-9]{48,}\b/gi;
const ADDRESS = /\b\d{1,6}\s+(?:[A-Za-z][A-Za-z.'-]*\s+){1,5}(?:Street|St|Road|Rd|Avenue|Ave|Boulevard|Blvd|Drive|Dr|Lane|Ln|Court|Ct|Way|Place|Pl|Terrace|Ter)\b(?:[.,]?\s*(?:Apt|Unit|Suite|#)\s*[\w-]+)?/gi;
const VERIFICATION_CODE = /(?<!<)(?:verification|security|authentication|one[- ]time|otp|2fa|验证码|动态码)(?:\s+code)?[^\d\r\n]{0,12}\d{4,8}(?!\d)/gi;
const KEEP_EMAILS = ["noreply@anthropic.com", "noreply@github.com"];
const BARE_CODE = /^\s*\d{4,8}\s*$/g;
const IMAGE_REF = /\[image:[^\]\r\n]*(?:\]|$)/gi;

function luhn(s) {
  const d = s.replace(/\D/g, "");
  if (d.length < 13 || d.length > 19) return false;
  let sum = 0, alt = false;
  for (let i = d.length - 1; i >= 0; i--) { let n = +d[i]; if (alt) { n *= 2; if (n > 9) n -= 9; } sum += n; alt = !alt; }
  return sum % 10 === 0;
}
const WORD = /[A-Za-z0-9_]/;
const LOWER = /[a-z]/;
/** A pattern allowed inside handles still must not cut a word in half: "Chris" stays out of "Christine". */
const cutsWord = (s, start, end) => end < s.length && LOWER.test(s[end - 1]) && LOWER.test(s[end]);
/** A string value under a secret-named key ({ apiKey: "…" } in tool inputs), unless it is a reference or placeholder. */
const secretField = (k, x) => typeof x === "string" && x.length >= 6 && !/^[$<{]/.test(x) && SECRET_FIELD.test(k);

/**
 * Case-insensitive literal search for every name pattern in one pass over the text: patterns are indexed by
 * their first three characters, so each position costs one table lookup. Patterns come longest first;
 * overlapping hits keep the leftmost, then the longest, as a regex alternation would.
 */
function nameMatcher(names) {
  if (!names.length) return null;
  const key = (s, i) => s.charCodeAt(i) * 1e10 + s.charCodeAt(i + 1) * 1e5 + s.charCodeAt(i + 2);
  const index = new Map();
  names.forEach(([n, { boundary }], i) => {
    const p = n.toLowerCase();
    if (p.length < 3) return;
    const k = key(p, 0);
    (index.get(k) ?? index.set(k, []).get(k)).push({ p, boundary, i });
  });
  const slow = new RegExp(names.map(([n, { boundary }]) => (boundary ? `(?<![A-Za-z0-9_])${escapeRe(n)}(?![A-Za-z0-9_])` : escapeRe(n))).join("|"), "gi");
  return function find(s) {
    if (s.length < 3) return [];
    const lower = s.toLowerCase();
    if (lower.length !== s.length) return [...s.matchAll(slow)].map((m) => ({ start: m.index, end: m.index + m[0].length, text: m[0] })).filter((h) => !cutsWord(s, h.start, h.end));
    const out = [];
    for (let at = 0; at + 3 <= lower.length; at++) {
      const cands = index.get(key(lower, at));
      if (!cands) continue;
      for (const { p, boundary } of cands) {
        if (!lower.startsWith(p, at)) continue;
        if (boundary && ((at > 0 && WORD.test(s[at - 1])) || (at + p.length < s.length && WORD.test(s[at + p.length])))) continue;
        if (!boundary && cutsWord(s, at, at + p.length)) continue;
        out.push({ start: at, end: at + p.length, text: s.slice(at, at + p.length) });
        at += p.length - 1;
        break;
      }
    }
    return out;
  };
}

function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }

const COMMON_WORDS = new Set("song clay brow sola tong hong neil khan parker taylor jordan summer roman boston bologna santos silva franco carlo will mark may june april august grant bill art rich joy hope chase page rose dawn faith grace sky max ray jack frank lane long young king hill wood stone brown green white black gray grey bell ford hall love moon star sun lee li wang zhang chen liu yang zhao huang zhou wu xu sun ma zhu hu guo he lin luo gao zheng liang xie tang han feng deng cao peng zeng xiao tian dong pan yuan cai jiang yu du ye cheng wei su lu ding ren shen yao jin qu".split(" "));

/** "Xiaoyin Qu" -> xiaoyin qu, qu xiaoyin, xiaoyinqu, quxiaoyin, xiaoyin (long tokens also match inside handles). */
export function expandNames(names) {
  const out = new Map(); // pattern -> { boundary }
  for (const raw of names) {
    const n = String(raw).trim(); if (n.length < 3) continue;
    const toks = n.split(/[\s._-]+/).filter(Boolean);
    const add = (p, boundary) => { const k = p.toLowerCase(); if (p.length < 3) return; const prev = out.get(k); if (!prev || (prev.boundary && !boundary)) out.set(k, { boundary }); };
    add(n, true);
    if (toks.length > 1) { add(toks.join(" "), true); add([...toks].reverse().join(" "), true); add(toks.join(""), false); add([...toks].reverse().join(""), false); add(toks.join("_"), false); add(toks.join("."), true); }
    // A lone common word ("will", "mark", "root") is not removed everywhere; the full name still is.
    // Parts under 4 letters ("lie", "van", "kim") are too often ordinary words to remove on their own.
    for (const t of toks) if (toks.length === 1 || (t.length >= 4 && !COMMON_WORDS.has(t.toLowerCase()))) add(t, t.length < 5);
  }
  return [...out.entries()].sort((a, b) => b[0].length - a[0].length);
}

const NOT_NAMES = new Set("claude codex cursor gemini copilot muse assistant agent bot team all everyone there folks guys sir madam friends both world user users admin support info hello contact sales billing projects mail office help accounts jobs careers press news notifications security service customer legal privacy marketing noreply reply git github dev test example".split(" "));
const CAP = String.raw`[A-Z][a-z]+(?:[ \t]+[A-Z][a-z]+)?`;
const NAME_CUES = [
  /(?<![A-Za-z0-9])([A-Za-z]{2,})[._]([A-Za-z]{2,})@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, // first.last@ — the address goes anyway; the name in it is used everywhere
  new RegExp(String.raw`\b(?:Dr|Mr|Mrs|Ms|Mx|Prof)\.[ \t]*(${CAP})`, "g"),
  new RegExp(String.raw`(?:^|\n)[ \t>]*(?:Hi|Hello|Hey|Dear)[ \t]+(${CAP})[ \t]*[,，!]`, "g"),
  new RegExp(String.raw`(?:Best|Regards|Sincerely|Thanks|Thank you|Cheers|Warm regards|Best regards|Kind regards)[,，!]?[ \t]*\n[ \t>]*(${CAP})[ \t]*(?=\n|$)`, "g"),
  new RegExp(String.raw`\b[Pp]atient(?:[ \t]+[Nn]ame)?[ \t]*[:：][ \t]*(${CAP})`, "g"),
  /\buser ?name(?:\s+is|\s*[:：])\s*["'“]?([A-Za-z][A-Za-z0-9._-]{2,}?)["'”]?(?=[\s.,，。]|$)/gi,
];

/** People a session itself names: email local parts, titles (Dr. Okafor), greetings, sign-offs, patient and user names. */
export function namesInText(text) {
  const found = new Set();
  for (const re of NAME_CUES) for (const m of String(text).matchAll(re)) {
    const name = (m[2] ? `${m[1]} ${m[2]}` : m[1]).trim();
    const parts = name.toLowerCase().split(/\s+/);
    if (name.length >= 3 && !parts.some((p) => NOT_NAMES.has(p))) found.add(name);
  }
  return [...found];
}

function strings(v, out = []) {
  if (typeof v === "string") out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => strings(x, out));
  else if (v && typeof v === "object") for (const x of Object.values(v)) strings(x, out);
  return out;
}

/**
 * @param {object} opts
 * @param {string[]} [opts.names]   personal names / handles / orgs to replace with <NAME_n>
 * @param {string[]} [opts.terms]   any other literal strings to replace with <REDACTED>
 * @param {string[]} [opts.keepEmails] emails allowed to stay (e.g. noreply@anthropic.com)
 * @param {boolean} [opts.deriveNames] scrub() also removes the people the value itself names (default true)
 */
export function createScrubber(opts = {}) {
  let names = expandNames(opts.names ?? []);
  const terms = [...new Set((opts.terms ?? []).map((s) => s.trim()).filter((s) => s.length >= 3))].sort((a, b) => b.length - a.length);
  const keepEmails = new Set((opts.keepEmails ?? KEEP_EMAILS).map((e) => e.toLowerCase()));
  const emailMap = new Map();
  let nameTags = new Map(names.map(([n], i) => [n, `<NAME_${i + 1}>`]));
  let findNames = nameMatcher(names);
  function learnNames(more) {
    if (!more.length) return;
    names = expandNames([...(opts.names ?? []), ...more]);
    nameTags = new Map(names.map(([n], i) => [n, `<NAME_${i + 1}>`]));
    findNames = nameMatcher(names);
  }
  const termRes = terms.map((t) => new RegExp(escapeRe(t), "gi"));
  const report = { emails: 0, phones: 0, ips: 0, secrets: 0, cards: 0, ssn: 0, home_paths: 0, names: 0, terms: 0, blobs: 0, addresses: 0, verification_codes: 0, env_secrets: 0, json_secrets: 0, url_credentials: 0 };

  function scrubText(s) {
    if (typeof s !== "string" || !s) return s;
    let out = s;
    out = out.replace(IMAGE_REF, () => { report.blobs++; return "<IMAGE_OMITTED>"; });
    out = out.replace(ADDRESS, () => { report.addresses++; return "<ADDRESS>"; });
    out = out.replace(VERIFICATION_CODE, () => { report.verification_codes++; return "<VERIFICATION_CODE>"; });
    out = out.replace(BARE_CODE, () => { report.verification_codes++; return "<NUMBER_REDACTED>"; });
    out = out.replace(BASE64, () => { report.blobs++; return "<BLOB_OMITTED>"; });
    out = out.replace(LONGHEX, () => { report.blobs++; return "<HEX_OMITTED>"; });
    for (const re of SECRET_PATTERNS) out = out.replace(re, () => { report.secrets++; return "<SECRET>"; });
    out = out.replace(KV_SECRET, (_m, k) => { report.secrets++; return `${k}<SECRET>`; });
    out = out.replace(URL_SECRET, (_m, k) => { report.secrets++; return `${k}<SECRET>`; });
    out = out.replace(URL_CRED, (_m, k) => { report.url_credentials++; return `${k}<SECRET>`; });
    out = out.replace(ENV_SECRET, (_m, k) => { report.env_secrets++; return `${k}<SECRET>`; });
    out = out.replace(JSON_SECRET, (_m, k) => { report.json_secrets++; return `${k}<SECRET>`; });
    out = out.replace(ENV_PHONE, (_m, k) => { report.phones++; return `${k}<PHONE>`; });
    out = out.replace(EMAIL, (m) => {
      if (keepEmails.has(m.toLowerCase())) return m;
      if (!emailMap.has(m.toLowerCase())) emailMap.set(m.toLowerCase(), `<EMAIL_${emailMap.size + 1}>`);
      report.emails++; return emailMap.get(m.toLowerCase());
    });
    out = out.replace(SOCIAL, (_m, p) => { report.names++; return `${p}<PROFILE>`; });
    out = out.replace(E164, () => { report.phones++; return "<PHONE>"; });
    out = out.replace(CN_MOBILE, () => { report.phones++; return "<PHONE>"; });
    out = out.replace(US_PHONE, () => { report.phones++; return "<PHONE>"; });
    out = out.replace(LAST_DIGITS, (_m, k) => { report.cards++; return `${k}<LAST_DIGITS>`; });
    out = out.replace(CARD, (m) => (luhn(m) ? (report.cards++, "<CARD>") : m));
    out = out.replace(SSN, () => { report.ssn++; return "<SSN>"; });
    out = out.replace(PHONE, (m) => (m.replace(/\D/g, "").length >= 9 ? (report.phones++, "<PHONE>") : m));
    out = out.replace(IPV4, () => { report.ips++; return "<IP>"; });
    out = out.replace(HOME, (_m, p) => { report.home_paths++; return `${p}<USER>`; });
    out = out.replace(WINHOME, (_m, p) => { report.home_paths++; return `${p}<USER>`; });
    if (findNames) {
      const hits = findNames(out);
      if (hits.length) {
        let next = "", last = 0;
        for (const h of hits) { next += out.slice(last, h.start) + (nameTags.get(h.text.toLowerCase()) ?? "<NAME>"); last = h.end; report.names++; }
        out = next + out.slice(last);
      }
    }
    for (const re of termRes) out = out.replace(re, () => { report.terms++; return "<REDACTED>"; });
    return out;
  }

  function deep(v) {
    if (typeof v === "string") return scrubText(v);
    if (Array.isArray(v)) return v.map(deep);
    if (v && typeof v === "object") { const o = {}; for (const [k, x] of Object.entries(v)) o[scrubText(k)] = secretField(k, x) ? (report.json_secrets++, "<SECRET>") : deep(x); return o; }
    return v;
  }
  /** Deep-scrub any JSON value (strings inside objects/arrays), first learning the names it mentions anywhere. */
  function scrub(v) {
    if (opts.deriveNames !== false) learnNames(namesInText(strings(v).join("\n")));
    return deep(v);
  }
  return { scrub, scrubText, report };
}

/** Residual scan after scrubbing: anything that still looks like PII. Returns sample hits. */
export function residualScan(text, names = []) {
  const hits = [];
  const checks = [...SECRET_PATTERNS.map((p) => ["secret", p]), ["email", EMAIL], ["jwt", /eyJ[A-Za-z0-9_\-]{10,}\.eyJ/g], ["aws", /AKIA[0-9A-Z]{16}/g], ["ssn", SSN], ["social", SOCIAL], ["address", ADDRESS], ["verification_code", VERIFICATION_CODE], ["verification_code", BARE_CODE], ["image", IMAGE_REF], ["env_secret", ENV_SECRET], ["json_secret", JSON_SECRET], ["url_credential", URL_CRED], ["phone", ENV_PHONE], ["phone", E164], ["phone", CN_MOBILE], ["phone", US_PHONE]];
  const findNames = nameMatcher(expandNames(names).filter(([n]) => n.length >= 5));
  // source_identity is added after scrubbing; its "token" is a locally derived opaque hash, not a credential.
  const visit = (value, parent) => {
    if (typeof value === "string") {
      // A trace body may itself be a JSON string inside an upload envelope; scan its values, not its escaped text.
      if (/^\s*\{/.test(value)) { try { const parsed = JSON.parse(value); if (parsed && typeof parsed === "object" && !Array.isArray(parsed) && ("messages" in parsed || "body" in parsed || "format" in parsed)) return visit(parsed); } catch {} }
      for (const [kind, re] of checks) {
        const m = (value.match(re) ?? []).filter((x) => kind !== "email" || !KEEP_EMAILS.includes(x.toLowerCase()));
        if (m.length) hits.push({ kind, count: m.length, sample: m[0].slice(0, 40) });
      }
      const n = findNames?.(value) ?? [];
      if (n.length) hits.push({ kind: "name", count: n.length, sample: n[0].text.slice(0, 40) });
    } else if (Array.isArray(value)) value.forEach(visit);
    else if (value && typeof value === "object") for (const [key, child] of Object.entries(value)) { if (parent !== "source_identity" && secretField(key, child)) hits.push({ kind: "json_secret", count: 1, sample: key.slice(0, 40) }); visit(key); visit(child, key); }
  };
  visit(text);
  return hits;
}
