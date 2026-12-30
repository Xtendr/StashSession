import { useLayoutEffect, useRef, useState } from "react";
import { Choice } from "@/components/toggle";
import { div } from "@/lib/data";
import { cut, dates, line, ranges, ticks, type Day, type Range } from "@/lib/worth";

const NAMES: Record<Range, string> = { week: "7 days", month: "30 days", league: "League" };
const HEIGHT = 168, TOP = 12, BOTTOM = 24, RIGHT = 14, TIP = 168;
const short = (t: number) => new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
const long = (t: number) => new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "long" });

/** How the worth of the stash changed, one point for each day with a scan. */
export function WorthPanel({ saved, total }: { saved: Day[]; total: number }) {
  const [range, setRange] = useState<Range>("league");
  const days = line(saved, total, Date.now());
  const choices = ranges(days);
  const picked = choices.includes(range) ? range : "league";
  return (
    <section className="panel mb-2.5 p-1.25">
      <div className="flex h-10.5 items-center gap-3 pr-1 pl-2.25">
        <h2 className="flex-1 text-[13px] font-medium text-muted-foreground">Worth over time</h2>
        {choices.length > 0 && <Choice label="Period" value={picked} options={choices.map((r) => [r, NAMES[r]] as const)} onChange={setRange} />}
      </div>
      {days.length < 2 ? <p className="-mt-1 px-2.25 pb-2.5 text-[13px] leading-relaxed text-[#b9b9bf]">{saved.length ? "Your line starts today and grows each day you scan." : "Your line starts with your next scan and grows each day you scan."}</p> : <Chart all={days} days={cut(days, picked)} />}
    </section>
  );
}

function Chart({ all, days }: { all: Day[]; days: Day[] }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [at, setAt] = useState<number>();
  useLayoutEffect(() => {
    const e = box.current!;
    const watch = new ResizeObserver(() => setWidth(e.clientWidth));
    setWidth(e.clientWidth);
    watch.observe(e);
    return () => watch.disconnect();
  }, []);

  const values = days.map((d) => d.div);
  const marks = ticks(Math.min(...values), Math.max(...values));
  const [low, high] = [marks[0], marks[marks.length - 1]];
  const names = marks.map((m) => m.toLocaleString("en-US", { maximumFractionDigits: 3 }));
  const left = 14 + Math.max(...names.map((n) => n.length)) * 6.8;
  const [first, last] = [days[0].at, days[days.length - 1].at];
  const x = (t: number) => left + ((t - first) / (last - first)) * (width - left - RIGHT);
  const y = (v: number) => TOP + (1 - (v - low) / (high - low)) * (HEIGHT - TOP - BOTTOM);
  const path = days.map((d, i) => `${i ? "L" : "M"}${x(d.at).toFixed(1)} ${y(d.div).toFixed(1)}`).join("");
  const end = days[days.length - 1];
  const point = at === undefined ? undefined : days[Math.min(at, days.length - 1)];
  const before = point && all[all.indexOf(point) - 1];
  const change = point && before ? point.div - before.div : undefined;
  const name = (d: Day, f: (t: number) => string) => (d === end ? "Today" : f(d.at));
  const nearest = (px: number) => days.reduce((b, d, i) => (Math.abs(x(d.at) - px) < Math.abs(x(days[b].at) - px) ? i : b), 0);
  // beside the point when there's no room above it
  const tip = point && { px: x(point.at), py: y(point.div) };
  const above = tip && tip.py > 86;

  return (
    <div ref={box} className="relative" style={{ height: HEIGHT }}>
      {width > 0 && (
        <svg
          width={width}
          height={HEIGHT}
          className="block rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring/80"
          role="img"
          tabIndex={0}
          aria-label={`From ${div(days[0].div)} Divine on ${long(first)} to ${div(end.div)} today. Use the arrow keys for each day.`}
          onPointerMove={(e) => setAt(nearest(e.clientX - e.currentTarget.getBoundingClientRect().left))}
          onPointerLeave={() => setAt(undefined)}
          onBlur={() => setAt(undefined)}
          onKeyDown={(e) => {
            const by = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
            if (!by) return;
            e.preventDefault();
            setAt(Math.max(0, Math.min(days.length - 1, (at ?? days.length) + by)));
          }}
        >
          <defs><linearGradient id="worth" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#e3bd76" stopOpacity="0.2" /><stop offset="1" stopColor="#e3bd76" stopOpacity="0" /></linearGradient></defs>
          <g className="text-[11.5px]" fill="#8b8b92">
            {marks.map((m, i) => (
              <g key={m}>
                <path d={`M${left} ${y(m)}H${width - RIGHT}`} stroke="#fff" strokeOpacity={i ? 0.06 : 0.13} />
                <text x={left - 8} y={y(m) + 4} textAnchor="end">{names[i]}</text>
              </g>
            ))}
            {dates(first, last).map((t, i, l) => <text key={t} x={x(t)} y={HEIGHT - 6} textAnchor={i === 0 ? "start" : i === l.length - 1 ? "end" : "middle"}>{i === l.length - 1 ? "Today" : short(t)}</text>)}
          </g>
          <path d={`${path}V${y(low)}H${x(first)}Z`} fill="url(#worth)" />
          <path d={path} fill="none" stroke="#e3bd76" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
          <circle cx={x(end.at)} cy={y(end.div)} r="4.5" fill="#f0c778" stroke="#161618" strokeWidth="2" />
          {tip && <><path d={`M${tip.px} ${TOP}V${y(low)}`} stroke="#fff" strokeOpacity="0.28" /><circle cx={tip.px} cy={tip.py} r="4.5" fill="#fff" stroke="#161618" strokeWidth="2" /></>}
        </svg>
      )}
      {point && tip && (
        <div
          aria-live="polite"
          className="tip pointer-events-none absolute z-20 rounded-[10px] px-3 pt-2 pb-2.25 text-[12.5px] leading-normal text-[#b9b9bf]"
          style={{
            width: TIP,
            left: above ? Math.max(4, Math.min(tip.px - TIP / 2, width - TIP - 4)) : tip.px > width / 2 ? tip.px - TIP - 12 : tip.px + 12,
            ...(above ? { bottom: HEIGHT - tip.py + 11 } : { top: Math.max(tip.py - 20, 4) }),
          }}
        >
          <p className="text-[13px] font-semibold text-foreground">{name(point, long)}</p>
          <p className="flex justify-between gap-3">Worth <span className="font-medium text-foreground">{div(point.div)} div</span></p>
          {change !== undefined && <p className="flex justify-between gap-3">Since {short(before!.at)} <span className="font-medium text-foreground">{change >= 0 ? "+" : "−"}{div(Math.abs(change))}</span></p>}
        </div>
      )}
    </div>
  );
}
