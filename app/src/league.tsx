import { invoke } from "@tauri-apps/api/core";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useMemo, useState } from "react";
import { Amount, Tile } from "@/components/amount";
import { useApp } from "@/components/shell";
import { Term } from "@/components/tip";
import { Hero, Stats, type Stat } from "@/components/totals";
import { Button } from "@/components/ui/button";
import { cash, div, duration, faceOf, mapCount } from "@/lib/data";
import { average, basis, ENOUGH_MAPS, EXALTED, farmed, value, verdict, type Average, type Best, type By, type Farmed, type Played } from "@/lib/league";
import { cn } from "@/lib/utils";
import { iconFor, NameWindow } from "./farming";

const sessions = (n: number) => (n === 1 ? "1 session" : `${n} sessions`);
const other = (by: By): By => (by === "map" ? "hour" : "map");

/** History's other view: all finished sessions of this league together, or only the ones where you farmed `id`. */
export function League({ list, id, onPick, choice }: { list: Played[]; id?: string; onPick: (id?: string) => void; choice: React.ReactNode }) {
  const { state } = useApp();
  const [renaming, setRenaming] = useState(false);
  const { countMaps } = state.settings;
  const one = useMemo(() => (id ? list.filter((x) => x.session.strategy?.id === id) : []), [list, id]);
  // its last session can be given another name while it's open
  const only = one.length > 0;
  const a = useMemo(() => average(only ? one : list), [list, one, only]);
  const by = basis(a, countMaps);
  const v = value(a, by);
  const all = useMemo(() => (only ? [] : farmed(list, by)), [list, only, by]);
  const name = only ? one[0].session.strategy!.name : undefined;
  const known = state.strategies.find((s) => s.id === id);
  const exalted = state.session.prices[EXALTED]?.div ?? null;
  const rest = value(a, other(by));
  const stats: Stat[] = [
    ...(rest === null ? [] : [{ value: div(rest), label: `per ${other(by)}` }]),
    ...(a.maps ? [{ value: String(a.maps), label: a.maps === 1 ? "map" : "maps" }] : []),
    { value: String(a.sessions), label: a.sessions === 1 ? "session" : "sessions" },
    { value: duration(a.ms), label: "played" },
  ];
  const label = `${name ? `${name}, average` : "Average"} profit per ${by}`;
  const left = ENOUGH_MAPS - a.maps;
  const tabs = <Tabs a={a} exalted={exalted} />;
  return (
    <>
      {only ? (
        <div className="mb-2.5 flex min-h-7.5 items-center justify-between gap-3">
          <Button variant="secondary" size="xs" className="pl-1.5" onClick={() => onPick()}><ChevronLeft className="size-3.75" />All maps</Button>
          {known && <Button variant="secondary" size="xs" onClick={() => setRenaming(true)}>Rename</Button>}
        </div>
      ) : choice}
      {v !== null ? (
        <Hero icon={only ? iconFor(id!) : undefined} label={by === "map" && a.mixed ? <Term title="Profit per map" text="Only sessions with counted maps are part of this.">{label}</Term> : label} big={div(v)}><Stats stats={stats} /></Hero>
      ) : (
        <Hero
          icon={only ? iconFor(id!) : undefined}
          label={name ?? "This league"}
          title={!list.length ? "Your averages show up here" : by === "map" ? `${left} more ${left === 1 ? "map" : "maps"} until you see your average` : "Play an hour in total to see your average"}
        >{a.sessions > 0 && <Stats stats={stats} />}</Hero>
      )}
      {!list.length && <p className="px-2.25 text-sm leading-relaxed text-pretty text-muted-foreground">Finish a session, and you can see here what a map earns you and which items it comes from.</p>}
      {!countMaps && list.length > 0 && (
        <section className="panel mb-2.5 flex items-center gap-2.5 py-2.75 pr-3 pl-3.5 text-sm">
          <div className="min-w-0 flex-1 leading-tight">
            <p className="font-medium">Want your profit per map?</p>
            <p className="mt-0.75 text-xs text-muted-foreground">The app has to count your maps for that.</p>
          </div>
          <CountMaps />
        </section>
      )}
      {all.length ? <div className="grid items-start gap-x-2.5 min-[860px]:grid-cols-2"><Compare all={all} by={by} exalted={exalted} loose={a.sessions - all.reduce((t, f) => t + f.average.sessions, 0)} onPick={onPick} />{tabs}</div> : tabs}
      <Items key={id} items={a.items} exalted={exalted} />
      {!only && !all.length && list.length > 0 && (
        <section className="panel p-1.25">
          <h2 className="flex h-8.5 items-center px-2.25 text-[13px] font-medium">Compare what you farm</h2>
          <p className="px-2.25 pb-2.5 text-[13px] leading-relaxed text-pretty text-muted-foreground">Choose it on the Session page, and you can see here which pays best.</p>
        </section>
      )}
      {renaming && known && <NameWindow strategy={known} onDone={() => setRenaming(false)} />}
    </>
  );
}

function CountMaps() {
  const { go } = useApp();
  // if it can't be turned on, Settings says why
  return <Button variant="secondary" size="sm" onClick={() => invoke("set_count_maps", { on: true }).catch(() => go("settings"))}>Count maps</Button>;
}

const head = "flex h-9.5 items-center px-2.25 text-[13px] font-medium text-muted-foreground";
const more = "ml-11.25 rounded-md px-1.5 py-1 text-[13px] font-medium text-foreground/85 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/80";

function Compare({ all, by, exalted, loose, onPick }: { all: Farmed[]; by: By; exalted: number | null; loose: number; onPick: (id: string) => void }) {
  const { best, text } = verdict(all, by);
  const notes = [text, loose > 0 && `You didn't choose for ${sessions(loose)}. You can still do that under Days.`].filter(Boolean);
  return (
    <section className="panel mb-2.5 min-w-0 p-1.25">
      <h2 className={head}>What you farmed, average per {by}</h2>
      {all.map(({ id, name, average: a }) => {
        const v = value(a, by), rest = value(a, other(by));
        return (
          <button key={id} className="flex h-13 w-full items-center gap-2.75 rounded-lg pr-2.25 pl-1.5 text-left text-sm font-medium outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/80" onClick={() => onPick(id)}>
            <Tile code={iconFor(id)} />
            <span className="min-w-0 flex-1 leading-tight">
              <span className="block truncate">{name}</span>
              <span className="mt-0.5 block truncate text-xs font-normal text-muted-foreground">{by === "map" ? mapCount(a.maps) : `${duration(a.ms)} played`}</span>
            </span>
            {v === null ? <span className="text-[13px] font-normal text-muted-foreground">{by === "map" ? "Too few maps" : "Too little time"}</span> : (
              <span className="shrink-0 text-right leading-tight">
                <Amount v={v} exalted={exalted} tone={id === best ? "gold" : undefined} />
                {rest !== null && <span className="mt-0.5 block pr-6.25 text-xs font-normal text-muted-foreground">{cash(rest, exalted, true)} per {other(by)}</span>}
              </span>
            )}
            <ChevronRight className="size-3.75 shrink-0 text-muted-foreground opacity-70" />
          </button>
        );
      })}
      {notes.length > 0 && <div className="space-y-1.5 px-2.25 pt-1.5 pb-2.5 text-[13px] leading-relaxed text-pretty text-muted-foreground">{notes.map((n) => <p key={String(n)}>{n}</p>)}</div>}
    </section>
  );
}

function Tabs({ a, exalted }: { a: Average; exalted: number | null }) {
  if (!a.tabs.length) return null;
  const most = Math.max(...a.tabs.map((t) => t.value), 0);
  return (
    <section className="panel mb-2.5 min-w-0 p-1.25">
      <h2 className={head}><span className="flex-1">Profit by stash tab</span><Amount v={a.total} exalted={exalted} tone="gold" className="text-sm" /></h2>
      {a.tabs.map((t) => (
        <div key={t.id} className="flex h-13 items-center gap-2.75 pr-2.25 pl-1.5 text-sm font-medium">
          <Tile code={faceOf(t.id)} />
          <div className="min-w-0 flex-1 leading-tight">
            <div className="flex items-baseline gap-2">
              <span className="shrink-0">{t.label} tab</span>
              <span className="min-w-0 flex-1 truncate text-xs font-normal text-muted-foreground">{t.scanned < a.sessions && `scanned in ${t.scanned} of ${a.sessions}`}</span>
              <Amount v={t.value} exalted={exalted} />
            </div>
            <div aria-hidden="true" className="mt-1.75 mr-6.25 h-1.25 overflow-hidden rounded-full bg-white/7">
              {most > 0 && t.value > 0 && <div className="meter h-full rounded-full" style={{ width: `${(t.value / most) * 100}%` }} />}
            </div>
          </div>
        </div>
      ))}
      {a.costs > 0 && <div className="flex h-9.5 items-center gap-2 pr-2.25 pl-12.75 text-[13px] text-muted-foreground"><span className="flex-1">What you paid for maps</span><Amount v={-a.costs} exalted={exalted} tone="quiet" /></div>}
    </section>
  );
}

const SHOWN = 5;

function Items({ items, exalted }: { items: Best[]; exalted: number | null }) {
  const [all, setAll] = useState(false);
  const best = items.filter((i) => i.value > 0).slice(0, SHOWN);
  if (!items.length) return null;
  return (
    <section className="panel mb-2.5 p-1.25">
      <h2 className={head}>{all ? "All items" : "Items that earned you the most"}</h2>
      {(all ? items : best).map((i) => (
        <div key={i.tab + i.code} className="flex h-11 items-center gap-2.75 pr-2.25 pl-1.5 text-sm font-medium">
          <Tile code={i.code} />
          <div className="min-w-0 flex-1 leading-tight">
            <div className="truncate">{i.name}</div>
            <div className="mt-0.5 text-xs font-normal text-muted-foreground">{i.tab} tab</div>
          </div>
          <span className={cn("rounded-md px-1.5 py-0.5 text-[13px]", i.n > 0 ? "bg-gain/10 text-gain" : "bg-white/5 text-muted-foreground")}>{i.n > 0 ? "+" : "−"}{Math.abs(i.n).toLocaleString("en-US")}</span>
          <Amount v={i.value} exalted={exalted} className="min-w-19.5 text-right" />
        </div>
      ))}
      {items.length > best.length && <button className={cn(more, "mt-0.5 mb-1.5")} aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Show only the best" : "Show all items"}</button>}
    </section>
  );
}
