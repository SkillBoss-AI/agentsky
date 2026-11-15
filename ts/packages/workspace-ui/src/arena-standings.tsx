import type { ReactNode } from "react";

export type ArenaStandingsRow = { label: string; model: string; wins: number; losses: number; matches: number; winRate: number };

export type ArenaStandingsClasses = {
  table: string;
  headRow?: string;
  rankHead?: string;
  agentHead?: string;
  numberHead: string;
  matchesHead: string;
  row?: string;
  rankCell: string;
  agentCell?: string;
  agentLine: string;
  model: string;
  leading: string;
  rateCell: string;
  rate: string;
  meter: string;
  meterLeader: string;
  meterRest: string;
  rateValue: string;
  recordCell: string;
  matchesCell: string;
};

/** The row that leads outright, or -1 while the top win rate is shared or nobody has won. */
export function arenaLeaderIndex(rows: readonly Pick<ArenaStandingsRow, "wins" | "winRate">[]): number {
  const first = rows[0];
  return first?.wins && rows.slice(1).every((row) => row.winRate < first.winRate) ? 0 : -1;
}

/** The arena standings table. Hosts supply the frame, the agent's mark and the classes. */
export function ArenaStandings<Row extends ArenaStandingsRow>({ rows, rowKey, agent, leadingMark, matchesLabel = "Matches", classes }: {
  rows: readonly Row[];
  rowKey: (row: Row) => string;
  agent: (row: Row) => ReactNode;
  leadingMark: ReactNode;
  matchesLabel?: string;
  classes: ArenaStandingsClasses;
}) {
  const leader = arenaLeaderIndex(rows);
  return (
    <table className={classes.table}>
      <thead>
        <tr className={classes.headRow}>
          <th className={classes.rankHead}>#</th>
          <th className={classes.agentHead}>Agent</th>
          <th className={classes.numberHead}>Win rate</th>
          <th className={classes.numberHead}>Record</th>
          <th className={classes.matchesHead}>{matchesLabel}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row, index) => {
          const leads = index === leader;
          const percent = Math.round(row.winRate * 100);
          return (
            <tr key={rowKey(row)} className={classes.row}>
              <td className={classes.rankCell}>{index + 1}</td>
              <td className={classes.agentCell}>
                <span className={classes.agentLine}>
                  {agent(row)}
                  <span className={classes.model}>{row.model}</span>
                  {leads ? <span className={classes.leading}>{leadingMark} Leading</span> : null}
                </span>
              </td>
              <td className={classes.rateCell}>
                <span className={classes.rate}>
                  <span aria-hidden className={classes.meter}>
                    <span className={leads ? classes.meterLeader : classes.meterRest} style={{ width: `${percent}%` }} />
                  </span>
                  <span className={classes.rateValue}>{row.matches > 0 ? `${percent}%` : "—"}</span>
                </span>
              </td>
              <td className={classes.recordCell}>{row.wins}–{row.losses}</td>
              <td className={classes.matchesCell}>{row.matches}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
