/**
 * Parse a communication timestamp to epoch-ms, treating a timezone-less
 * transport string as UTC.
 *
 * Electric streams Postgres timestamps as naive strings while SSR supplies
 * Date/ISO values for the same row. One projection must map both shapes to the
 * same instant or a live row can move hours across its Comment boundary.
 */
export function communicationTimestampMs(at: Date | string): number {
  if (at instanceof Date) return at.getTime();
  const hasTz = /[zZ]$|[+-]\d{2}:?\d{2}$/.test(at);
  if (!hasTz && at.includes(":")) {
    const ms = new Date(`${at.replace(" ", "T")}Z`).getTime();
    if (!Number.isNaN(ms)) return ms;
  }
  return new Date(at).getTime();
}
