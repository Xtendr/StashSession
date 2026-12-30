import { Amount } from "@/components/amount";
import { useApp } from "@/components/shell";
import { clock, mapCount } from "@/lib/data";
import type { Maps, Run } from "@/lib/maps";

const minutes = (ms: number) => (ms < 60_000 ? "<1m" : `${Math.floor(ms / 60_000)}m`);

/** The maps of a session, in the parts between two scans: that's as exact as the profit can be. */
export function MapList({ maps, exalted }: { maps: Maps; exalted: number | null }) {
  const { state } = useApp();
  if (!maps.count && !maps.waiting.length)
    return <p className="panel px-3.5 py-3 text-sm leading-relaxed text-muted-foreground">{state.settings.countMaps ? "No maps yet. Each one shows up here when you enter it." : "Counting maps is off. You can turn it on in Settings."}</p>;
  let left = maps.count;
  return (
    <div className="grid gap-2.5">
      {maps.waiting.length > 0 && (
        <Part title={`Since your last scan, ${mapCount(maps.waiting.length)}`} runs={maps.waiting} first={maps.count + 1}>
          <span className="font-normal">Not scanned yet</span>
        </Part>
      )}
      {maps.stretches.map((s) => {
        left -= s.runs.length;
        return (
          <Part key={s.from} title={`${clock(s.from)} to ${clock(s.to)}, ${mapCount(s.runs.length)}`} runs={s.runs} first={left + 1}>
            <Amount v={s.value} exalted={exalted} tone="gold" className="text-sm" />
          </Part>
        );
      })}
    </div>
  );
}

function Part({ title, runs, first, children }: { title: string; runs: Run[]; first: number; children: React.ReactNode }) {
  return (
    <section className="panel min-w-0 p-1.25">
      <h2 className="flex h-8.5 items-center gap-3 px-2.25 text-[13px] font-medium text-muted-foreground"><span className="min-w-0 flex-1 truncate">{title}</span>{children}</h2>
      <ol>
        {runs.map((r, i) => (
          <li key={r.at} className="flex h-8.5 items-center gap-2.75 pr-2.25 pl-1.5 text-sm font-medium">
            <span className="w-8.5 shrink-0 text-center text-[12.5px] font-normal text-[#8b8b92]">{first + i}</span>
            <span className="min-w-0 flex-1 truncate">{r.name}</span>
            <span className="text-[13px] font-normal text-muted-foreground">{clock(r.at)}</span>
            <span className="w-13 text-right text-[13px] font-normal text-foreground/90">{minutes(r.ms)}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}
