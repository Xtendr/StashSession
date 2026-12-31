import { invoke } from "@tauri-apps/api/core";
import { ChevronDown, Layers, Plus } from "lucide-react";
import { Dialog, DropdownMenu } from "radix-ui";
import { useMemo, useState } from "react";
import { ItemIcon, Tile } from "@/components/amount";
import { useApp } from "@/components/shell";
import { Button } from "@/components/ui/button";
import { div, mapCount, summarise, type Session, type Summary } from "@/lib/data";
import { against, average, basis, ENOUGH_MAPS, inLeague, value, type Strategy } from "@/lib/league";
import { cn } from "@/lib/utils";
import { usePast } from "./history";

const FACES: Record<string, string> = { abyss: "AbyssPinnacleKey", breach: "CurrencyBreachShard", delirium: "DistilledEmotion10", expedition: "Expedition2LogbookMedved", ritual: "OmenOnChaosLowestLevelMod" };
/** Your own ones all get a crisis fragment. */
export const iconFor = (id: string) => FACES[id] ?? "BurningMonolithKey1";

/** This league's finished sessions with their profit, or undefined while they load. */
export function useLeague() {
  const { state, layout } = useApp();
  const past = usePast();
  const { league } = state.settings;
  return useMemo(() => past?.filter((s) => inLeague(s, state)).map((session) => ({ session, sum: summarise(session, layout) })), [past, layout, league, state.leagueSince]);
}

/** Pick what a session farmed. `past` when it's one from History. */
export function FarmMenu({ session, past, children }: { session: Session; past?: boolean; children: React.ReactNode }) {
  const { state } = useApp();
  const [adding, setAdding] = useState(false);
  const choose = (id: string | null) => invoke("set_strategy", { started: past ? session.started : null, id });
  const item = "flex h-8.5 cursor-pointer items-center gap-2.5 rounded-[7px] px-2.25 outline-none data-highlighted:bg-white/9 data-[state=checked]:bg-white/9";
  return (
    <>
      <DropdownMenu.Root modal={false}>
        <DropdownMenu.Trigger asChild>{children}</DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content align="end" sideOffset={6} collisionPadding={12} className="float z-50 max-h-(--radix-dropdown-menu-content-available-height) w-58 animate-in overflow-y-auto rounded-xl p-1.25 text-[13px] font-medium duration-100 fade-in-0 zoom-in-98">
            <DropdownMenu.Label className="px-2.25 pt-1.5 pb-1.5 text-xs font-normal text-muted-foreground">{past ? "What did you farm?" : "What are you farming?"}</DropdownMenu.Label>
            <DropdownMenu.RadioGroup value={session.strategy?.id ?? ""} onValueChange={(v) => choose(v || null)}>
              {state.strategies.map((s) => (
                <DropdownMenu.RadioItem key={s.id} value={s.id} className={item}><ItemIcon code={iconFor(s.id)} className="size-4.5" /><span className="min-w-0 flex-1 truncate">{s.name}</span></DropdownMenu.RadioItem>
              ))}
              <DropdownMenu.RadioItem value="" className={item}><Layers className="size-4.5 p-px text-muted-foreground" />A bit of everything</DropdownMenu.RadioItem>
            </DropdownMenu.RadioGroup>
            <DropdownMenu.Separator className="mx-1 my-1.25 h-px bg-white/8" />
            <DropdownMenu.Item className={item} onSelect={() => setAdding(true)}><Plus className="size-4.5 p-px" />Add your own</DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      {adding && <NameWindow onDone={() => setAdding(false)} onSaved={choose} />}
    </>
  );
}

const TITLES = { above: "Above your", below: "Below your", close: "Close to your" };

/** The line on the Session page: this session next to your average. */
export function FarmLine({ s }: { s?: Summary }) {
  const { state, details } = useApp();
  const list = useLeague();
  const now = state.session.strategy;
  const played = useMemo(() => (now ? list?.filter((x) => x.session.strategy?.id === now.id) : list), [list, now?.id]);
  const a = useMemo(() => average(played ?? []), [played]);
  if (!list) return null;
  const by = basis(a, state.settings.countMaps);
  const usual = value(a, by);
  const name = now ? `${now.name} average` : "average";
  const how = s && against(s, a, by);
  const title = usual === null ? `No ${name} yet` : `${how ? TITLES[how] : "Your"} ${name}`;
  const sub = usual === null ? `It shows after ${by === "map" ? `${ENOUGH_MAPS} finished maps` : "an hour of finished sessions"}`
    : by === "map" ? `${div(usual)} per map, from ${mapCount(a.maps)}`
    : `${div(usual)} per hour, from ${a.sessions === 1 ? "1 session" : `${a.sessions} sessions`}`;
  const text = (
    <>
      <Tile code={now ? iconFor(now.id) : "CurrencyModValues"} />
      <span className="min-w-0 flex-1 text-left leading-tight">
        <span className={cn("block truncate", how === "above" && "text-gain")}>{title}</span>
        <span className="mt-0.5 block truncate text-xs font-normal text-muted-foreground">{sub}</span>
      </span>
    </>
  );
  const row = "flex h-11 min-w-0 flex-1 items-center gap-2.75 rounded-lg pl-1.5";
  return (
    <section className="panel mb-2.5 flex items-center gap-2 p-1.25 pr-3 text-sm font-medium">
      {list.length ? (
        <button className={cn(row, "pr-2.5 outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/80")} aria-label={`${title}, ${sub}. Details`} onClick={() => details(played?.length ? now?.id : undefined)}>
          {text}<span className="text-[13px] max-[439px]:hidden">Details</span>
        </button>
      ) : <div className={row}>{text}</div>}
      <FarmMenu session={state.session}>
        <Button variant="secondary" size="xs" aria-label={now ? `Farming ${now.name}. Change it` : "What are you farming?"} className="shrink-0 px-2.5!"><span className="max-w-24 truncate">{now?.name ?? "Farming"}</span><ChevronDown className="size-3.5" /></Button>
      </FarmMenu>
    </section>
  );
}

/** In History: what a finished session was. */
export function FarmPast({ session }: { session: Session }) {
  const now = session.strategy;
  return (
    <div className="flex items-center gap-2.75 pt-0.5 pr-2.25 pb-1 pl-12.75 text-[13px] text-muted-foreground">
      <span className="min-w-0 flex-1 truncate">{now ? `Farmed ${now.name}` : "What did you farm?"}</span>
      <FarmMenu session={session} past>
        <button className="flex h-7 items-center gap-1 rounded-md px-1.5 font-medium text-foreground/85 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/80">{now ? "Change" : "Choose"}<ChevronDown className="size-3.5" /></button>
      </FarmMenu>
    </div>
  );
}

/** Its name is all there is to it. Without `strategy` it makes a new one. */
export function NameWindow({ strategy, onDone, onSaved }: { strategy?: Strategy; onDone: () => void; onSaved?: (id: string) => void }) {
  const [name, setName] = useState(strategy?.name ?? "");
  const [error, setError] = useState("");
  const save = async () => {
    if (!name.trim()) return;
    try {
      const id = await invoke<string>("save_strategy", { strategy: { id: strategy?.id ?? "", name } });
      onSaved?.(id);
      onDone();
    } catch (e) {
      setError(String(e));
    }
  };
  return (
    <Dialog.Root open onOpenChange={(o) => { if (!o) onDone(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 animate-in bg-[#060607]/72 duration-150 fade-in-0" />
        <Dialog.Content aria-describedby={undefined} className="float fixed top-[max(4rem,14vh)] left-1/2 z-50 w-[min(27.5rem,calc(100vw-2.5rem))] -translate-x-1/2 animate-in rounded-[14px] text-sm duration-150 fade-in-0 slide-in-from-top-2">
          <Dialog.Title className="sr-only">{strategy ? `Rename ${strategy.name}` : "Add what you farm"}</Dialog.Title>
          <form onSubmit={(e) => { e.preventDefault(); save(); }}>
            <div className="flex h-13.5 items-center gap-2.5 border-b border-white/7 pr-2.5 pl-4">
              <input aria-label="Name" placeholder="What are you farming?" maxLength={24} autoFocus onFocus={(e) => e.target.select()} className="h-full min-w-0 flex-1 bg-transparent text-base font-medium caret-gold outline-none placeholder:font-normal placeholder:text-[#96969d]" value={name} onChange={(e) => { setError(""); setName(e.target.value); }} />
              <Button type="button" variant="secondary" size="xs" onClick={onDone}>Close</Button>
            </div>
            <p role="status" className={cn("px-4 pt-3.5 pb-4 text-[13px] leading-relaxed text-pretty text-muted-foreground", error && "text-warn")}>
              {error || (strategy ? "Finished sessions get the new name too. Remove takes it off the list, and finished sessions keep it." : "Give it a short name, like Bosses or Breach with Ritual.")}
            </p>
            <div className="flex min-h-12.5 items-center justify-end gap-2 border-t border-white/7 py-2 pr-2.5 pl-4">
              {strategy && <Button type="button" variant="ghost" size="sm" onClick={() => invoke("remove_strategy", { id: strategy.id }).then(onDone)}>Remove</Button>}
              <Button type="submit" size="sm" disabled={!name.trim()}>{strategy ? "Save" : "Add"}</Button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
