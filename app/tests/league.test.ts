import assert from "node:assert/strict";
import { test } from "node:test";
import type { Session } from "../src/lib/data.ts";
import { against, average, basis, farmed, inLeague, readCost, verdict, type Played } from "../src/lib/league.ts";
import { mapsOf } from "../src/lib/maps.ts";

const HOUR = 3_600_000;
const c = (n: number) => ({ n, check: false, rounded: false });
const session = (o: Partial<Session> = {}): Session => ({ started: 0, last: HOUR, breaks: 0, tabs: {}, excluded: [], prices: {}, ...o });
type Item = [code: string, gain: number, each: number, excluded?: boolean];
/** One tab with these items, played for `hours`. */
const played = (id: string | undefined, items: Item[], count: number, hours: number, { costs = 0, scans = 2, tab = "currency" } = {}): Played => {
  const rows = items.map(([code, gain, each, excluded = false]) => ({ tab, code, name: code, start: c(0), now: c(gain), gain, value: gain * each, check: false, excluded }));
  const value = scans > 1 ? rows.reduce((t, r) => t + (r.excluded ? 0 : r.value), 0) : 0;
  return {
    session: session({ strategy: id ? { id, name: id } : undefined, tabs: { [tab]: { first_at: 0, last_at: 1, scans, start: {}, now: {} } } }),
    sum: { total: value - costs, costs, ms: hours * HOUR, maps: { count }, groups: [{ id: tab, label: tab, scans, value, rows, checks: 0 }] },
  };
};

test("costs come off each part and the average, but not for maps after the last scan", () => {
  const s = session({
    last: 100, tabs: { t: { first_at: 0, last_at: 100, scans: 3, start: { x: c(0) }, now: { x: c(10) }, steps: [{ at: 50, counts: { x: 6 } }] } },
    prices: { x: { div: 1, at: 0, old: false } }, maps: [{ at: 10, name: "a", ms: 5 }, { at: 20, name: "b", ms: 5 }, { at: 60, name: "c", ms: 5 }, { at: 120, name: "d", ms: 5 }],
  });
  const m = mapsOf(s, { t: ["x"] }, 10, 0.5);
  assert.deepEqual(m.stretches.map((x) => x.value), [3.5, 5]);
  assert.equal(m.perMap, 8.5 / 3);
  assert.equal(m.waiting.length, 1);
});

test("sessions add up, tab by tab and item by item", () => {
  const a = average([
    played(undefined, [["div", 8, 1], ["rib", 1, 3], ["ex", -10, 0.1]], 6, 1),
    played("breach", [["div", 2, 1], ["rib", 5, 3, true]], 4, 1, { costs: 1 }),
    played(undefined, [["omen", 1, 6]], 10, 2, { tab: "rituals" }),
  ]);
  assert.deepEqual([a.sessions, a.maps, a.total, a.costs, a.perMap, a.perHour, a.luck], [3, 20, 17, 1, 0.85, 4.25, 6]);
  assert.deepEqual(a.tabs, [{ id: "currency", label: "currency", value: 12, scanned: 2 }, { id: "rituals", label: "rituals", value: 6, scanned: 1 }]);
  assert.equal(a.tabs.reduce((t, x) => t + x.value, 0) - a.costs, a.total);
  assert.deepEqual(a.items.map((i) => [i.code, i.n, i.value]), [["div", 10, 10], ["omen", 1, 6], ["rib", 1, 3], ["ex", -10, -1]]);
});

test("a tab scanned only once isn't profit, and one without changes was still scanned", () => {
  const same = played(undefined, [["div", 1, 1]], 5, 1), none = played(undefined, [], 5, 1), once = played(undefined, [["div", 90, 1]], 5, 1, { scans: 1 });
  none.sum.groups = [];
  const a = average([same, none, once]);
  assert.deepEqual([a.tabs, a.items.length], [[{ id: "currency", label: "currency", value: 1, scanned: 2 }], 1]);
});

test("a tab without changes in the first session still gets its name", () => {
  const none = played(undefined, [], 5, 1);
  none.sum.groups = [];
  assert.equal(average([none, played(undefined, [["div", 1, 1]], 5, 1)]).tabs[0].label, "currency");
});

test("sessions without counted maps are only in the profit per hour", () => {
  const a = average([played(undefined, [["div", 20, 1]], 10, 1), played(undefined, [["div", 100, 1]], 0, 1)]);
  assert.deepEqual([a.perMap, a.perHour, a.mixed], [2, 60, true]);
});

test("too little says nothing, and the other one is shown if there's enough for that", () => {
  const few = average([played(undefined, [["div", 9, 1]], 9, 0.9)]);
  assert.deepEqual([few.perMap, few.perHour, basis(few, true), basis(few, false)], [null, null, "map", "hour"]);
  const old = average([played(undefined, [["div", 9, 1]], 0, 5)]);
  assert.equal(basis(old, true), "hour");
  const both = average([played(undefined, [["div", 9, 1]], 20, 5)]);
  assert.deepEqual([basis(both, true), basis(both, false)], ["map", "hour"]);
  assert.equal(average([]).perMap, null);
});

test("what you farmed, the best first and too few maps last, below a loss", () => {
  const list = farmed([played("few", [["div", 50, 1]], 2, 0.2), played("loss", [["div", -5, 1]], 20, 3), played("good", [["div", 20, 1]], 5, 1), played("good", [["div", 20, 1]], 5, 1), played(undefined, [["div", 1, 1]], 5, 1)], "map");
  assert.deepEqual(list.map((f) => [f.id, f.average.perMap]), [["good", 4], ["loss", -0.25], ["few", null]]);
});

test("says who pays best only if one lucky item couldn't change it", () => {
  const f = (id: string, chaos: number, omens = 0) => played(id, [["chaos", chaos, 0.1], ["omen", omens, 6]], 40, 5);
  const say = (...l: Played[]) => verdict(farmed(l, "map"), "map");
  assert.deepEqual(say(f("a", 500)), {});
  assert.deepEqual(say(f("a", 500), f("b", 100)), { best: "a", text: "a pays best so far." });
  assert.deepEqual(say(f("a", 100, 1), f("b", 110)), { text: "a and b are too close to call." });
  assert.deepEqual(say(f("a", 900), f("b", 100, 1), f("c", 110)), { best: "a", text: "a pays best so far. b and c are too close to call." });
  assert.deepEqual(say(f("a", 100, 1), f("b", 120), f("c", 110)), { text: "a, b and c are too close to call." });
});

test("this session next to the average", () => {
  const a = average([played(undefined, [["div", 20, 1]], 20, 4)]);
  const now = (perMap: number, count = 5, checks = 0) => against({ checks, perHour: 9, ms: HOUR, maps: { count, perMap } }, a, "map");
  assert.deepEqual([now(1.2), now(0.8), now(1.05), now(3, 4), now(3, 9, 1)], ["above", "below", "close", undefined, undefined]);
  assert.equal(against({ checks: 0, perHour: 9, ms: HOUR, maps: { count: 0, perMap: null } }, a, "hour"), "above");
  assert.equal(against({ checks: 0, perHour: 9, ms: HOUR / 4, maps: { count: 0, perMap: null } }, a, "hour"), undefined);
  const loss = average([played(undefined, [["div", -20, 1]], 20, 4)]);
  assert.equal(against({ checks: 0, perHour: 0, ms: HOUR, maps: { count: 9, perMap: -0.5 } }, loss, "map"), "above");
});

test("only this league's sessions", () => {
  const state = { leagueSince: 100, settings: { league: "B" } } as Parameters<typeof inLeague>[1];
  assert.deepEqual([session({ league: "A", started: 200 }), session({ league: "B", started: 50 }), session({ started: 50 }), session({ started: 150 })].map((s) => inLeague(s, state)), [false, true, false, true]);
});

test("costs as people type them", () => {
  assert.deepEqual(["", "0,25", " 3 ", ".5", "2.", "a", "1.2.3", "-1", "."].map(readCost), [0, 0.25, 3, 0.5, 2, null, null, null, null]);
});

test("a session too short for a rate isn't in the profit per hour", () => {
  const short = played(undefined, [["div", 50, 1]], 0, 0);
  short.sum.perHour = null;
  const a = average([played(undefined, [["div", 2, 1]], 0, 2), short]);
  assert.deepEqual([a.perHour, a.total], [1, 52]);
});
