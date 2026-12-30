import { deepStrictEqual as same, ok } from "node:assert";
import test from "node:test";
import type { Session } from "../src/lib/data.ts";
import { mapsOf } from "../src/lib/maps.ts";

const c = (n: number) => ({ n, check: false, rounded: false });
const run = (at: number, ms = 5) => ({ at, name: "Riverside", ms });
const base = (): Session => ({
  started: 100, last: 1010, breaks: 0, excluded: [], prices: { div: { div: 1, at: 0, old: false }, rib: { div: 2, at: 0, old: false } },
  maps: [run(200), run(300), run(600, 20), run(1200)],
  tabs: {
    // scanned at the start, after two maps, and at the end
    currency: { first_at: 100, last_at: 1000, scans: 3, start: { div: c(10) }, now: { div: c(19) }, steps: [{ at: 500, counts: { div: 14 } }] },
    abyss: { first_at: 110, last_at: 1010, scans: 3, start: { rib: c(1) }, now: { rib: c(2) }, steps: [{ at: 510, counts: {} }] },
  },
});
const codes = { currency: ["div"], abyss: ["rib"] };

test("each part of a session gets what the scan after it found", () => {
  const m = mapsOf(base(), codes, 11);
  same([m.count, m.ms, m.rest, m.waiting.length], [3, 30, 880, 1]);
  same(m.stretches.map((x) => [x.from, x.to, x.runs.length, x.value]), [[510, 1010, 1, 7], [110, 510, 2, 4]]);
  ok(Math.abs(m.perMap! - 11 / 3) < 1e-9);
});

test("the parts always add up to the total", () => {
  const s = base();
  s.excluded = ["rib"];
  s.maps!.push(run(700));
  const m = mapsOf(s, codes, 9);
  same(m.stretches.reduce((t, x) => t + x.value, 0), 9);
});

test("a session without maps, also from before they were counted", () => {
  const s = base();
  delete s.maps;
  for (const t of Object.values(s.tabs)) delete t.steps;
  const m = mapsOf(s, codes, 11);
  same([m.count, m.perMap, m.stretches.length], [0, null, 0]);
});
