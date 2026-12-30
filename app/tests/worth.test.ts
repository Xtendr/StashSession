import { deepStrictEqual as same } from "node:assert";
import test from "node:test";
import { cut, dates, line, midnight, ranges, ticks } from "../src/lib/worth.ts";

const at = (d: number, h = 12, m = 11) => new Date(2026, m, d, h).getTime();

test("ends with today, once", () => {
  const l = line([{ at: at(27, 22), div: 5 }, { at: at(29, 9), div: 7 }], 9, at(29, 21));
  same(l.map((d) => d.div), [5, 9]);
  same(l[0].at, midnight(at(27)));
  same(line([], 9, at(29)).length, 1);
});

test("ranges only when they make a difference", () => {
  const span = (n: number) => line([{ at: at(29) - n * 86_400_000, div: 1 }], 2, at(29));
  same(ranges(span(7)), []);
  same(ranges(span(12)), ["week", "league"]);
  same(ranges(span(40)), ["week", "month", "league"]);
  same(cut(span(40), "week").length, 2); // nothing in the last week but today
});

test("round numbers on the axis", () => {
  same(ticks(3, 170.6), [0, 100, 200]);
  same(ticks(150, 170.6), [140, 160, 180]);
  for (const [a, b] of [[0, 0], [0.02, 0.09], [150, 170.6], [7, 7], [3, 12], [900, 41000]]) {
    const t = ticks(a, b);
    if (t[0] > a || t[t.length - 1] < b || t.length < 2 || t.length > 5) throw Error(`${a} to ${b}: ${t}`);
  }
});

test("dates over a change of the clock", () => {
  same(dates(midnight(at(20, 0, 9)), midnight(at(29, 0, 9))).map((d) => new Date(d).getDate()), [20, 23, 26, 29]);
  same(dates(midnight(at(28)), midnight(at(29))).length, 2);
});
