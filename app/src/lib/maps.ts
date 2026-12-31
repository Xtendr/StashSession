import type { Session } from "./data";

export type Run = { at: number; name: string; ms: number };
/** Maps played between two scans, and what the second one found. */
export type Stretch = { from: number; to: number; runs: Run[]; value: number };
export type Maps = {
  /** Played before the latest scan, so their loot is in the total. */
  count: number;
  /** Time in those maps, and the rest of the time played. */
  ms: number;
  rest: number;
  perMap: number | null;
  /** Newest first. */
  stretches: Stretch[];
  /** Entered since the latest scan. */
  waiting: Run[];
};

/** What a session had gained at the scans up to `time`. Same rules as the total. */
function gainedBy(s: Session, codes: Record<string, string[]>, time: number) {
  let sum = 0;
  for (const [id, t] of Object.entries(s.tabs)) {
    // the start and the latest scan have every number, the ones in between only what differs from the start
    const step = t.last_at <= time ? undefined : (t.steps ?? []).filter((x) => x.at <= time).pop();
    if (t.last_at > time && !step) continue;
    for (const code of codes[id] ?? []) {
      const start = t.start[code]?.n;
      const now = step ? (step.counts[code] ?? start) : t.now[code]?.n;
      if (start == null || now == null || s.excluded.includes(code)) continue;
      sum += (now - start) * (s.prices[code]?.div ?? 0);
    }
  }
  return sum;
}

/** `codes` are the items that count in each tab, `each` is what a map cost. `total` is from before those costs. */
export function mapsOf(s: Session, codes: Record<string, string[]>, total: number, each = 0): Maps {
  const runs = s.maps ?? [];
  const done = runs.filter((r) => r.at < s.last);
  const scans = [...new Set(Object.values(s.tabs).flatMap((t) => [t.first_at, ...(t.steps ?? []).map((x) => x.at), t.last_at]))].sort((a, b) => a - b);
  // scans with no map in between belong together, like the six tabs one after another
  const stretches: Stretch[] = [];
  for (const r of done) {
    const from = scans.filter((t) => t <= r.at).pop() ?? s.started;
    const last = stretches[stretches.length - 1];
    if (last?.from === from) last.runs.push(r);
    else stretches.push({ from, to: s.last, runs: [r], value: 0 });
  }
  let before = 0;
  stretches.forEach((x, i) => {
    const next = stretches[i + 1];
    if (next) x.to = next.from;
    const by = next ? gainedBy(s, codes, x.to) : total;
    x.value = by - before - x.runs.length * each;
    before = by;
  });
  const ms = done.reduce((t, r) => t + r.ms, 0);
  return {
    count: done.length,
    ms,
    rest: Math.max(s.last - s.started - s.breaks - ms, 0),
    perMap: done.length ? total / done.length - each : null,
    stretches: stretches.reverse(),
    waiting: runs.filter((r) => r.at >= s.last),
  };
}
