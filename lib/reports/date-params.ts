/**
 * "YYYY-MM-DD", for building Transactions page filter links. Client-safe
 * (no DB import). Reads local date components rather than going through
 * `toISOString` (which converts to UTC first) — callers build `d` from
 * local `new Date(year, month, day)` components, so a UTC round-trip would
 * shift the date by a day whenever the server's TZ isn't UTC.
 */
export function toDateParam(d: Date) {
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${month}-${day}`;
}

const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Turns an inclusive `to` filter string into a comparison bound for
 * `timestamptz` columns. Date-only `"YYYY-MM-DD"` values are converted to
 * the start of the following UTC day (`< nextDay`) so transactions later on
 * the end date aren't dropped; full ISO timestamps stay inclusive (`<=`).
 */
export function upperDateBound(value: string): { exclusive: boolean; date: Date } {
  if (DATE_ONLY_RE.test(value)) {
    const d = new Date(`${value}T00:00:00.000Z`);
    d.setUTCDate(d.getUTCDate() + 1);
    return { exclusive: true, date: d };
  }
  return { exclusive: false, date: new Date(value) };
}

/** [first day of month, last day of month] as "YYYY-MM-DD" params, from a "YYYY-MM" key. */
export function monthRange(month: string) {
  const [year, m] = month.split("-").map(Number);
  return {
    from: toDateParam(new Date(year, m - 1, 1)),
    to: toDateParam(new Date(year, m, 0)),
  };
}
