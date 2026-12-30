export type Day = { at: number; div: number };
export type Range = "week" | "month" | "league";
const DAY = 86_400_000;

/** Midnight where you are, so days are evenly spread whatever the time of the scan. */
export const midnight = (t: number) => new Date(t).setHours(0, 0, 0, 0);

/** The saved days, ending with what the stash is worth right now. */
export function line(saved: Day[], total: number, now: number): Day[] {
  const today = midnight(now);
  return [...saved.filter((d) => midnight(d.at) < today).map((d) => ({ at: midnight(d.at), div: d.div })), { at: today, div: total }];
}

/** Which ranges show less than everything. */
export function ranges(days: Day[]): Range[] {
  const span = (days[days.length - 1].at - days[0].at) / DAY;
  return span <= 7.5 ? [] : span <= 30.5 ? ["week", "league"] : ["week", "month", "league"];
}

export function cut(days: Day[], range: Range): Day[] {
  if (range === "league") return days;
  const from = days[days.length - 1].at - (range === "week" ? 7.5 : 30.5) * DAY;
  const shown = days.filter((d) => d.at >= from);
  // a line needs two ends
  return shown.length > 1 ? shown : days.slice(-2);
}

/** Two to four round numbers around the values. Starts at zero unless that would flatten the line. */
export function ticks(min: number, max: number): number[] {
  const low = min > max * 0.5 ? min : 0;
  const rough = (max - low || max || 1) / 2;
  const ten = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].find((m) => m * ten >= rough * 0.999)! * ten;
  const out = [Math.floor(low / step + 1e-9) * step];
  while (out.length < 2 || out[out.length - 1] < max - step * 1e-9) out.push(out[out.length - 1] + step);
  return out.map((t) => Number(t.toPrecision(12)));
}

/** Up to four dates for the axis, always with both ends. */
export function dates(from: number, to: number): number[] {
  const days = Math.round((to - from) / DAY);
  const parts = Math.min(3, days);
  return Array.from({ length: parts + 1 }, (_, i) => midnight(from + Math.round((days * i) / parts) * DAY + DAY / 2));
}
