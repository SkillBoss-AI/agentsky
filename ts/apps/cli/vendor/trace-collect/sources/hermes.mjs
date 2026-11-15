// Hermes keeps modern sessions in state.db and legacy JSON dumps in sessions/.
// The state reader exports only rows owned by one session, including inactive history.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { normalizeChatMessages } from "../normalize.mjs";

const python = (script, ...args) => execFileSync("python3", ["-c", script, ...args], { encoding: "utf8", maxBuffer: 512 * 1024 * 1024 });
const SNAPSHOT = `import sqlite3,sys
from pathlib import Path
s=sqlite3.connect(Path(sys.argv[1]).as_uri()+'?mode=ro',uri=True)
d=sqlite3.connect(sys.argv[2])
s.backup(d)
d.close();s.close()`;
const READ = `import sqlite3,json,sys
c=sqlite3.connect(sys.argv[1]);c.row_factory=sqlite3.Row
if len(sys.argv)==2:
 print(json.dumps([r[0] for r in c.execute('SELECT id FROM sessions ORDER BY started_at,id')]))
 sys.exit()
sid=sys.argv[2]; gaps=[]
def clean(row,table):
 out={}
 for k,v in dict(row).items():
  if isinstance(v,bytes):
   try:
    text=v.decode('utf8');json.loads(text);out[k]=text
   except (ValueError,UnicodeError):
    out[k]={'omitted':'opaque binary cannot be safely decoded and redacted'}
    gaps.append(table+'.'+k+': opaque binary omitted')
  else: out[k]=v
 return out
s=clean(c.execute('SELECT * FROM sessions WHERE id=?',(sid,)).fetchone(),'sessions')
messages=[clean(r,'messages') for r in c.execute('SELECT * FROM messages WHERE session_id=? ORDER BY id',(sid,))]
records=[{'table':'sessions','row':s}]+[{'table':'messages','row':r} for r in messages]
for row in c.execute("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name"):
 table=row[0]
 if table in ('sessions','messages') or table.startswith('sqlite_'):continue
 ident='"'+table.replace('"','""')+'"'
 cols={r[1] for r in c.execute('PRAGMA table_info('+ident+')')}
 if table=='system_prompts' and 'hash' in cols and s.get('system_prompt_hash'):
  records.extend({'table':table,'row':clean(r,table)} for r in c.execute('SELECT * FROM '+ident+' WHERE hash=?',(s['system_prompt_hash'],)))
 if 'session_id' in cols:
  records.extend({'table':table,'row':clean(r,table)} for r in c.execute('SELECT * FROM '+ident+' WHERE session_id=?',(sid,)))
print(json.dumps({'session':s,'messages':messages,'records':records,'gaps':gaps}))`;
const decode = (value) => { if (typeof value !== "string") return value; try { return JSON.parse(value); } catch { return value; } };
const iso = (value) => { if (value == null) return null; const n = typeof value === "number" ? value * 1000 : value; const time = new Date(n); return Number.isFinite(time.getTime()) ? time.toISOString() : null; };

function roots(home) {
  const base = path.join(home, ".hermes");
  const out = [path.join(base, "sessions"), path.join(base, "state.db")];
  try { for (const p of fs.readdirSync(path.join(base, "profiles"), { withFileTypes: true })) if (p.isDirectory()) out.push(path.join(base, "profiles", p.name, "state.db"), path.join(base, "profiles", p.name, "sessions")); } catch {}
  return out;
}

export default {
  id: "hermes", name: "Hermes", kind: "native", roots,
  *collect(source) {
    if (!source.endsWith("state.db") || !fs.statSync(source).isFile()) return;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hermes-state-"));
    const snapshot = path.join(dir, "snapshot.db");
    try {
      python(SNAPSHOT, source, snapshot);
      for (const id of JSON.parse(python(READ, snapshot))) {
        const { session, messages, records, gaps } = JSON.parse(python(READ, snapshot, String(id)));
        const trace = normalizeChatMessages({
          harness: "hermes", session_id: String(id), model: session.model || "", cwd: session.cwd || session.git_repo_root || "",
          started_at: iso(session.started_at), ended_at: iso(session.ended_at),
          messages: messages.map((m) => ({ ...m, content: decode(m.content), tool_calls: decode(m.tool_calls), timestamp: iso(m.timestamp) })),
        }, { source });
        yield { ...trace, session_id: String(id), source_files: undefined, title: session.title || trace.title,
          ...(session.parent_session_id ? { parent_session_id: session.parent_session_id } : {}),
          raw_source: records.map((record) => JSON.stringify(record)).join("\n") + "\n",
          ...(gaps.length ? { source_gaps: [...new Set(gaps)] } : {}),
        };
      }
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  },
};
