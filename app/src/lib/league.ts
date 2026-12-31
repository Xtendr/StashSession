import type { Session, State, Summary } from "./data";

/** What you farm, if you want to say so. */
export type Strategy = { id: string; name: string };

export const EXALTED = "Metadata/Items/Currency/CurrencyAddModToRare";

/** One lucky item would decide the average below these. */
export const ENOUGH_MAPS = 10;
export const ENOUGH_TIME = 3_600_000;
/** The session being played needs less, it's only held against the average. */
const TONIGHT_MAPS = 5;
const TONIGHT_TIME = 1_800_000;

export type By = "map" | "hour";
export type Played = { session: Session; sum: Pick<Summary, "total" | "costs" | "ms" | "groups"> & { perHour?: number | null; maps: { count: number } } };
export type Best = { code: string; name: string; tab: string; n: number; value: number };
export type Average = {
  sessions: number;
  maps: number;
  ms: number;
  total: number;
  /** What the maps cost, already off the total. */
  costs: number;
  perMap: number | null;
  perHour: number | null;
  /** Some sessions have no counted maps, so they're only in the profit per hour. */
  mixed: boolean;
  /** `scanned` is in how many of the sessions. */
  tabs: { id: string; label: string; value: number; scanned: number }[];
  /** The best first. What was used up is negative. */
  items: Best[];
  /** Value of the best single item gained: this much can be luck. */
  luck: number;
};

/** Only this league: other prices, other game. Older sessions don't say which one they're from. */
export const inLeague = (s: Session, state: Pick<State, "leagueSince" | "settings">) =>
  s.league ? s.league === state.settings.league : s.started >= state.leagueSince;

/** Finished sessions taken together. */
export function average(list: Played[]): Average {
  const tabs = new Map<string, Average["tabs"][number]>();
  const items = new Map<string, Best>();
  let maps = 0, mapTotal = 0, ms = 0, rateMs = 0, rateTotal = 0, total = 0, costs = 0, luck = 0;
  for (const { session, sum } of list) {
    total += sum.total;
    costs += sum.costs;
    ms += sum.ms;
    // too short to say anything about a rate, or it isn't known how long it took
    if (sum.perHour !== null) {
      rateMs += sum.ms;
      rateTotal += sum.total;
    }
    if (sum.maps.count) {
      maps += sum.maps.count;
      mapTotal += sum.total;
    }
    for (const g of sum.groups) {
      // scanned once: only the start is known
      if (g.scans < 2) continue;
      const t = tabs.get(g.id) ?? { id: g.id, label: g.label, value: 0, scanned: 0 };
      tabs.set(g.id, t);
      t.label = g.label;
      t.value += g.value;
      for (const r of g.rows) {
        if (r.excluded || !r.gain || !r.value) continue;
        const key = `${g.id} ${r.code}`;
        const i = items.get(key) ?? { code: r.code, name: r.name, tab: g.label, n: 0, value: 0 };
        items.set(key, i);
        i.n += r.gain;
        i.value += r.value;
        if (r.gain > 0) luck = Math.max(luck, r.value / r.gain);
      }
    }
    // a tab where nothing changed was scanned too
    for (const [id, t] of Object.entries(session.tabs)) {
      if (t.scans < 2) continue;
      const x = tabs.get(id) ?? { id, label: "", value: 0, scanned: 0 };
      tabs.set(id, x);
      x.scanned++;
    }
  }
  return {
    sessions: list.length, maps, ms, total, costs, luck,
    perMap: maps >= ENOUGH_MAPS ? mapTotal / maps : null,
    perHour: rateMs >= ENOUGH_TIME ? rateTotal / (rateMs / 3_600_000) : null,
    mixed: maps > 0 && list.some((x) => !x.sum.maps.count),
    tabs: [...tabs.values()].filter((t) => t.value).sort((a, b) => b.value - a.value),
    items: [...items.values()].filter((i) => i.n).sort((a, b) => b.value - a.value),
  };
}

export const value = (a: Average, by: By) => (by === "map" ? a.perMap : a.perHour);

/** Per map if there's enough for it, else per hour. The other way around when maps aren't counted. */
export function basis(a: Average, countMaps: boolean): By {
  const [first, second]: By[] = countMaps ? ["map", "hour"] : ["hour", "map"];
  return value(a, first) === null && value(a, second) !== null ? second : first;
}

export type Farmed = { id: string; name: string; average: Average };

/** What you farmed, the best first. The ones without enough maps or time come last. */
export function farmed(list: Played[], by: By): Farmed[] {
  const all = new Map<string, { name: string; list: Played[] }>();
  for (const x of list) {
    const f = x.session.strategy;
    if (!f) continue;
    const one = all.get(f.id) ?? { name: f.name, list: [] };
    all.set(f.id, one);
    one.list.push(x);
  }
  const rank = (f: Farmed) => value(f.average, by) ?? -Infinity;
  return [...all]
    .map(([id, x]) => ({ id, name: x.name, average: average(x.list) }))
    .sort((a, b) => (rank(a) === rank(b) ? b.average.ms - a.average.ms || a.name.localeCompare(b.name) : rank(b) - rank(a)));
}

/** Would one lucky item have changed the order? */
function close(a: Farmed, b: Farmed, by: By) {
  const much = (x: Farmed) => (by === "map" ? x.average.maps : x.average.ms / 3_600_000);
  const gap = value(a.average, by)! - value(b.average, by)!;
  return gap * Math.min(much(a), much(b)) <= Math.max(a.average.luck, b.average.luck);
}

const and = (names: string[]) => (names.length < 2 ? names.join() : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

/** Which one pays best, and in words how sure that is. `list` comes from `farmed`. */
export function verdict(list: Farmed[], by: By): { best?: string; text?: string } {
  const known = list.filter((f) => value(f.average, by) !== null);
  if (known.length < 2) return {};
  const [first, second, ...rest] = known;
  const tied = (from: Farmed, others: Farmed[]) => [from, ...others.filter((o) => close(from, o, by))].map((f) => f.name);
  if (close(first, second, by)) return { text: `${and(tied(first, [second, ...rest]))} are too close to call.` };
  const next = tied(second, rest);
  return { best: first.id, text: `${first.name} pays best so far.${next.length > 1 ? ` ${and(next)} are too close to call.` : ""}` };
}

/** How the session being played is doing. Nothing while it's too short to say. */
export function against(s: Pick<Summary, "checks" | "perHour" | "ms"> & { maps: { count: number; perMap: number | null } }, a: Average, by: By): "above" | "below" | "close" | undefined {
  const usual = value(a, by);
  const now = by === "map" ? (s.maps.count >= TONIGHT_MAPS ? s.maps.perMap : null) : s.ms >= TONIGHT_TIME ? s.perHour : null;
  // a number that still needs checking can change the profit
  if (usual === null || now === null || s.checks) return undefined;
  if (Math.abs(now - usual) <= Math.abs(usual) * 0.1) return "close";
  return now > usual ? "above" : "below";
}

/** A cost as typed: a comma works too. Null when it isn't a number. */
export function readCost(text: string) {
  const t = text.trim().replace(",", ".");
  return t === "" ? 0 : /^(\d+\.?\d*|\.\d+)$/.test(t) ? Number(t) : null;
}
