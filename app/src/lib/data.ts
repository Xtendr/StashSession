import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useRef, useState } from "react";
import { mapsOf, type Maps, type Run } from "./maps";
import { EXALTED, type Strategy } from "./league";
import type { Day as WorthDay } from "./worth";

export type Count = { n: number | null; check: boolean; rounded: boolean; read?: number };
export type TabScan = { first_at: number; last_at: number; scans: number; start: Record<string, Count>; now: Record<string, Count>; steps?: { at: number; counts: Record<string, number> }[] };
export type Session = {
  started: number;
  last: number;
  /** Time between finishing and continuing. */
  breaks: number;
  tabs: Record<string, TabScan>;
  excluded: string[];
  prices: Record<string, { div: number; at: number; old: boolean }>;
  maps?: Run[];
  /** What was farmed, if you said so. */
  strategy?: Strategy;
  /** What you paid for each map, in Divine. */
  map_cost?: number;
  league?: string;
};
export type State = {
  settings: { scanKey: string; overlayKey: string; overlayOn: boolean; overlayCorner: string; league: string | null; withGame: boolean; askWithGame: boolean; countMaps: boolean; askCountMaps: boolean; buyMaps: boolean; mapCost: number };
  ready: boolean;
  setup: boolean;
  session: Session;
  /** A long time without a scan or a map, in milliseconds, until you say what it was. */
  gap: number | null;
  /** Latest scan of each tab, whichever session it was in. */
  stash: Record<string, { at: number; counts: Record<string, Count> }>;
  /** What the stash was worth at the end of each day with a scan, in this league. */
  worth: WorthDay[] | null;
  strategies: Strategy[];
  /** Counts from before this belong to another league. */
  leagueSince: number;
  leagues: string[];
  priceTime: number | null;
  priceError: string | null;
  keyErrors: string[];
  pastCount: number;
  /** Goes up when a past session changes. */
  pastTurn: number;
  /** The last thing you did that can be taken back. */
  undo: { kind: "leave" | "count" | "change" | "confirm" | "add" | "remove" | "finish" | "restart" | "split" | "away" | "played"; code: string | null; at: number } | null;
  version: string;
};
/** A `guest` is an item from elsewhere that a slot for anything can hold. */
export type Layout = { id: string; label: string; items: { code: string; name: string; guest?: boolean }[] }[];
/** `help` when Help has an answer. `tab` when it reports a scan, with the items in it that weren't recognised. */
export type Notice = { kind: "ok" | "warn"; text: string; tab?: string; unknown?: number; help?: "stash"; at: number };

/** One item to stand for each tab. */
const FACES: Record<string, string> = {
  currency: "CurrencyModValues",
  abyss: "AbyssalBenchTicketArmourHigh",
  essence: "CurrencyPerfectEssenceCaster",
  expedition: "Expedition2Logbook",
  liquid: "DistilledEmotion6",
  rituals: "OmenOnAnnulRemovePrefixes",
};
export const faceOf = (tab: string) => FACES[tab] ?? FACES.currency;

/** Someone who alt-tabs out of the game should still find what went wrong. */
const PROBLEM = 5 * 60_000;

export function useStore(main = false) {
  const [state, setState] = useState<State>();
  const [layout, setLayout] = useState<Layout>([]);
  const [notice, setNotice] = useState<Notice>();
  useEffect(() => {
    let timer = 0;
    const offs = [
      listen<State>("state", (e) => setState(e.payload)),
      listen<Notice>("notice", (e) => {
        setNotice({ ...e.payload, at: Date.now() });
        clearTimeout(timer);
        timer = window.setTimeout(() => setNotice(undefined), main && e.payload.help ? PROBLEM : e.payload.kind === "warn" ? 9000 : 5000);
      }),
    ];
    invoke<Layout>("layout").then(setLayout);
    Promise.all(offs).then(() => invoke<State>("get_state").then(setState));
    return () => {
      clearTimeout(timer);
      offs.forEach((o) => o.then((f) => f()));
    };
  }, []);
  return { state, layout, notice, seen: () => setNotice(undefined) };
}

/** Items the latest scan changed. `turn` goes up with each such scan, so the highlight can play again. */
export type Fresh = { codes: Set<string>; turn: number };
export function useFresh(s: Session): Fresh {
  const prev = useRef(s);
  const [fresh, setFresh] = useState<Fresh>({ codes: new Set(), turn: 0 });
  useEffect(() => {
    const old = prev.current;
    prev.current = s;
    if (old.started !== s.started) return;
    const codes = new Set<string>();
    for (const [id, t] of Object.entries(s.tabs)) {
      const before = old.tabs[id];
      if (!before || before.scans === t.scans) continue;
      for (const [code, c] of Object.entries(t.now)) if (c.n !== before.now[code]?.n) codes.add(code);
    }
    if (codes.size) setFresh((f) => ({ codes, turn: f.turn + 1 }));
  }, [s]);
  return fresh;
}

export type Row = {
  tab: string;
  code: string;
  name: string;
  start: Count;
  now: Count;
  gain: number | null;
  value: number | null;
  /** When an older price is from, in seconds. */
  old?: number;
  check: boolean;
  excluded: boolean;
};
export type Group = { id: string; label: string; scans: number; value: number; rows: Row[]; checks: number };
export type Summary = {
  total: number;
  /** The total is one minus the other. Both are positive. */
  gained: number;
  spent: number;
  /** The part of `spent` that went into running the maps. */
  costs: number;
  /** Numbers the app wants you to look at, so the total isn't final. */
  checks: number;
  perHour: number | null;
  ms: number;
  maps: Maps;
  /** Tabs with something to show: a gain, a loss or a number to check. */
  groups: Group[];
  unchanged: string[];
  /** Scanned once so far, so there is nothing to compare yet. */
  startOnly: string[];
  unscanned: string[];
  /** Value of one Exalted Orb in Divine, for showing small amounts. */
  exalted: number | null;
};

/** A rate from only a few minutes says nothing useful. */
const RATE_AFTER = 10 * 60_000;

/** Everything both windows show, worked out from one session. */
export function summarise(s: Session, layout: Layout): Summary {
  const groups: Group[] = [];
  const unscanned: string[] = [];
  const unchanged: string[] = [];
  const startOnly: string[] = [];
  for (const tab of layout) {
    const scan = s.tabs[tab.id];
    if (!scan) {
      unscanned.push(tab.label);
      continue;
    }
    const rows: Row[] = [];
    let checks = 0;
    for (const { code, name } of tab.items) {
      const start = scan.start[code];
      const now = scan.now[code];
      if (!start || !now) continue;
      const gain = start.n === null || now.n === null ? null : now.n - start.n;
      const check = start.check || now.check;
      if (!gain && !check) continue;
      const price = s.prices[code];
      const excluded = s.excluded.includes(code);
      if (check && !excluded) checks++;
      rows.push({ tab: tab.id, code, name, start, now, gain, check, excluded, old: price?.old ? price.at : undefined, value: gain === null || !price ? (gain === 0 ? 0 : null) : gain * price.div });
    }
    rows.sort((a, b) => Number(b.check) - Number(a.check) || (b.value ?? 0) - (a.value ?? 0));
    const value = rows.reduce((t, r) => t + (r.excluded ? 0 : (r.value ?? 0)), 0);
    if (scan.scans === 1) startOnly.push(tab.label);
    else if (!rows.length) unchanged.push(tab.label);
    if (rows.length) groups.push({ id: tab.id, label: tab.label, scans: scan.scans, value, rows, checks });
  }
  groups.sort((a, b) => b.value - a.value);
  const loot = groups.reduce((t, g) => t + g.value, 0);
  const counted = groups.flatMap((g) => g.rows).filter((r) => !r.excluded && r.value);
  const gained = counted.reduce((t, r) => t + Math.max(r.value!, 0), 0);
  const ms = s.last - s.started - s.breaks;
  const each = s.map_cost ?? 0;
  const maps = mapsOf(s, Object.fromEntries(layout.map((t) => [t.id, t.items.map((i) => i.code)])), loot, each);
  const costs = maps.count * each;
  const total = loot - costs;
  return { total, costs, maps, gained, spent: gained - total, checks: groups.reduce((t, g) => t + g.checks, 0), ms, groups, unchanged, startOnly, unscanned, exalted: s.prices[EXALTED]?.div ?? null, perHour: rate(total, ms) };
}
const rate = (total: number, ms: number) => (ms >= RATE_AFTER ? total / (ms / 3_600_000) : null);

/** Has it been compared at least once? */
export const hasGains = (s: Session) => Object.values(s.tabs).some((t) => t.scans > 1);

export type Day = { key: string; date: Date; sessions: { session: Session; sum: Summary }[]; total: number; ms: number; maps: number; perHour: number | null };

/** Sessions by the day they started, in the order given. Each one keeps its own prices. */
export function byDay(list: Session[], layout: Layout): Day[] {
  const days = new Map<string, Day>();
  for (const session of list) {
    const date = new Date(session.started);
    const key = date.toDateString();
    const day = days.get(key) ?? { key, date, sessions: [], total: 0, ms: 0, maps: 0, perHour: null };
    const sum = summarise(session, layout);
    day.sessions.push({ session, sum });
    day.total += sum.total;
    day.ms += sum.ms;
    day.maps += sum.maps.count;
    days.set(key, day);
  }
  // a minute-long session says nothing about a rate, here either
  for (const day of days.values()) {
    const long = day.sessions.filter((x) => x.sum.perHour !== null);
    const ms = long.reduce((t, x) => t + x.sum.ms, 0);
    day.perHour = rate(long.reduce((t, x) => t + x.sum.total, 0), ms);
  }
  return [...days.values()];
}

export type Held = { code: string; name: string; tab: string; count: Count; each: number | null; value: number | null; old?: number };
/** The stash "tab" for items you add yourself. */
export const BY_HAND = "manual";
/** What the scanned tabs are worth at the newest prices, which the session being played always has. */
export function worth(state: State, layout: Layout) {
  const prices = state.session.prices;
  const items: Held[] = [];
  const tabs: { id: string; label: string; value: number; at: number }[] = [];
  const missing: string[] = [];
  // items added by hand can be anything
  const own = { id: BY_HAND, label: "Added by hand", items: [...new Map(layout.flatMap((t) => t.items).map((i) => [i.code, i])).values()] };
  for (const tab of [...layout, own]) {
    const held = state.stash[tab.id];
    if (tab === own && !Object.keys(held?.counts ?? {}).length) continue;
    if (!held) {
      missing.push(tab.label);
      continue;
    }
    let value = 0;
    for (const { code, name } of tab.items) {
      const c = held.counts[code];
      if (!c || c.n === 0) continue;
      const each = prices[code]?.div ?? null;
      const v = c.n === null || each === null ? null : c.n * each;
      value += v ?? 0;
      items.push({ code, name, tab: tab.id, count: c, each, value: v, old: prices[code]?.old ? prices[code].at : undefined });
    }
    tabs.push({ id: tab.id, label: tab.label, value, at: held.at });
  }
  tabs.sort((a, b) => b.value - a.value);
  items.sort((a, b) => Number(b.count.check) - Number(a.count.check) || (b.value ?? -1) - (a.value ?? -1));
  return { total: tabs.reduce((t, x) => t + x.value, 0), tabs, items, missing, known: own.items, exalted: prices[EXALTED]?.div ?? null };
}

/** Which currency reads best for an amount: Divine from 0.1 up, Exalted below. */
export function amount(v: number, exalted: number | null): { text: string; unit: "divine" | "exalted" } {
  if (Math.abs(v) >= 0.1 || !exalted || Math.abs(v) < 1e-9) return { text: div(v), unit: "divine" };
  const e = v / exalted;
  const a = Math.abs(e);
  if (a < 0.1) return { text: e < 0 ? "-<0.1" : "<0.1", unit: "exalted" };
  return { text: e.toLocaleString("en-US", { maximumFractionDigits: a < 10 ? 1 : 0, minimumFractionDigits: a < 10 ? 1 : 0 }), unit: "exalted" };
}
/** The same in a sentence. */
export function cash(v: number, exalted: number | null, bare = false) {
  const a = amount(v, exalted);
  return `${a.text.replace("-", "−")}${a.unit === "exalted" ? " ex" : bare ? "" : " div"}`;
}
export const iconOf = (code: string) => `/i/${code.split("/").pop()}.webp`;

/** Divine amounts: two decimals normally, more for tiny values so they don't all read 0.00. */
export function div(v: number) {
  const a = Math.abs(v);
  if (a < 1e-9) return "0";
  if (a < 0.0001) return v < 0 ? "-<0.0001" : "<0.0001";
  const d = a >= 100 ? 1 : a >= 0.01 ? 2 : a >= 0.001 ? 3 : 4;
  return v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
}
export function duration(ms: number) {
  const m = Math.floor(ms / 60_000);
  if (m < 1) return "Under a minute";
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
}
/** The same in the middle of a sentence. */
export const spent = (ms: number) => (ms < 60_000 ? "under a minute" : duration(ms));
export const mapCount = (n: number) => (n === 1 ? "1 map" : `${n} maps`);
export const clock = (t: number) => new Date(t).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
/** Time today, day and time otherwise. */
export function when(t: number) {
  const d = new Date(t);
  return d.toDateString() === new Date().toDateString() ? clock(t) : `${d.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}, ${clock(t)}`;
}
