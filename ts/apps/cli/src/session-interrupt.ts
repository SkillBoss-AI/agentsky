/** `sky session interrupt` stops by run id: one named run, every run, or (with neither) your own active run. */
export type InterruptOptions = { run?: string; all?: boolean };
export type InterruptAnswer = { status: string; run_id?: string; runs?: { run_id: string }[]; placement?: { machine?: string } };

/** The request body for POST /sessions/{id}/interrupt. Undefined sends no body, as before. */
export function interruptBody(opts: InterruptOptions): { run_id?: string; all?: true } | undefined {
  if (opts.run && opts.all) throw new Error("pass --run <id> or --all, not both");
  if (opts.run) return { run_id: opts.run };
  if (opts.all) return { all: true };
  return undefined;
}

/** What the person reads once the stop is accepted. */
export function interruptLine(res: InterruptAnswer): string {
  if (res.status === "no_turn") return "nothing in flight";
  if (res.placement?.machine) return `stopping it on ${res.placement.machine}`;
  if (res.runs) return res.runs.length ? `interrupting ${res.runs.length} run${res.runs.length === 1 ? "" : "s"}: ${res.runs.map(run => run.run_id).join(", ")}` : "nothing in flight";
  return res.run_id ? `interrupting ${res.run_id}` : "interrupting";
}
