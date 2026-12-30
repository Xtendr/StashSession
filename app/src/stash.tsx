import { invoke } from "@tauri-apps/api/core";
import { Check, ChevronDown, CornerDownLeft, List, Plus, Search, X } from "lucide-react";
import { Dialog, DropdownMenu } from "radix-ui";
import { useEffect, useRef, useState } from "react";
import { Amount, ItemIcon, Tile, Worth } from "@/components/amount";
import { CheckCount, CountEditor, question, useEditing } from "@/components/count-editor";
import { Kbd, Shell, useApp } from "@/components/shell";
import { Hero, Stats, useCountUp } from "@/components/totals";
import { Button } from "@/components/ui/button";
import { BY_HAND, clock, div, faceOf, when, worth, type Held } from "@/lib/data";
import { cn } from "@/lib/utils";
import { WorthPanel } from "./worth-chart";

const SHOWN = 20;
const matches = (name: string, find: string) => find.toLowerCase().split(/\s+/).every((w) => name.toLowerCase().includes(w));
const put = (tab: string, code: string, n: number) => invoke("set_stash", { tab, code, n });

/** Prices are from the end of an hour. The app looks for the next ones a few minutes after the next one ends. */
function feed(time: number) {
  const next = (time + 3600) * 1000;
  return {
    title: `Prices from ${clock(time * 1000)}`,
    text: `Grinding Gear Games publishes prices once an hour.${next + 10 * 60_000 > Date.now() ? ` The next ones come shortly after ${clock(next)}.` : ""}`,
  };
}

export function StashPage() {
  const { state, layout } = useApp();
  const [picked, setTab] = useState<string>();
  const [all, setAll] = useState(false);
  const [find, setFind] = useState("");
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useEditing<string>();
  const w = worth(state, layout);
  const tab = w.tabs.find((t) => t.id === picked)?.id; // "Added by hand" goes away with its last item
  const total = useCountUp(w.total, 0);
  const key = <Kbd>{state.settings.scanKey}</Kbd>;
  const some = w.tabs.length > 0;

  useEffect(() => {
    if (!some || adding !== undefined) return;
    const on = (e: KeyboardEvent) => {
      if (e.code !== "KeyE" || e.ctrlKey || e.altKey || e.shiftKey || e.target instanceof HTMLInputElement) return;
      setEditing((x) => !x);
    };
    addEventListener("keydown", on);
    return () => removeEventListener("keydown", on);
  }, [some, adding !== undefined]);

  const add = <Button size="sm" onClick={() => setAdding("")}><Plus className="size-3.5" /> Add item</Button>;
  const dialog = adding !== undefined && <AddItem start={adding} known={w.known} onDone={() => setAdding(undefined)} />;
  if (!some)
    return (
      <Shell status={state.settings.league} actions={add}>
        <Hero label="Your stash" title="Scan a tab to see what it's worth" />
        <p className="px-2.25 text-sm leading-relaxed text-muted-foreground">Open a stash tab in the game and press {key}. Gear, maps and normal tabs can't be read.</p>
        {dialog}
      </Shell>
    );

  const scanned = w.tabs.filter((t) => t.id !== BY_HAND);
  const newest = Math.max(...scanned.map((t) => t.at));
  // tabs scanned one after another belong together
  const older = scanned.filter((t) => newest - t.at > 10 * 60_000);
  const items = w.items.filter((i) => (!tab || i.tab === tab) && matches(i.name, find));
  const rows = all ? items : items.slice(0, SHOWN);

  return (
    <Shell
      status={<span className="block truncate">{state.settings.league}</span>}
      actions={<><Button variant="ghost" size="sm" className="gap-1.75 px-2" aria-pressed={editing} onClick={() => setEditing(!editing)}>{editing ? "Done" : "Edit"} <Kbd>E</Kbd></Button>{add}</>}
    >
      <Hero label="Divine in your stash" big={w.exalted ? div(total) : "…"}>
        <Stats
          stats={[
            { value: `${scanned.length} of ${layout.length}`, label: "tabs scanned" },
            ...(scanned.length ? [{ value: when(newest), label: "last scan" }] : []),
            ...(state.priceTime ? [{ value: clock(state.priceTime * 1000), label: "prices from", tip: feed(state.priceTime) }] : []),
          ]}
        />
      </Hero>
      {w.exalted !== null && <WorthPanel saved={state.worth ?? []} total={w.total} />}
      {(older.length > 0 || w.missing.length > 0) && (
        <p className="mb-2.5 px-2.25 text-[13px] leading-relaxed text-muted-foreground">
          {older.length > 0 && <>Older scan: {older.map((t) => `${t.label} ${when(t.at)}`).join(", ")}. </>}
          {w.missing.length > 0 && <>Not scanned: {w.missing.join(", ")}. </>}
          Press {key} on {older.length + w.missing.length > 1 ? "those tabs" : "that tab"} to update.
        </p>
      )}
      <section className="panel overflow-hidden px-1.25 pb-1.25">
        <div className="-mx-1.25 mb-1.25 flex h-12.5 items-center gap-2.5 border-b border-white/7 pr-1.25 pl-4">
          <Search className="size-4 shrink-0 text-muted-foreground" />
          <input
            aria-label="Search your stash"
            placeholder="Search your stash"
            className="h-full min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-[#8b8b92]"
            value={find}
            onChange={(e) => { setFind(e.target.value); setAll(false); }}
            onKeyDown={(e) => { if (e.key === "Escape") setFind(""); }}
          />
          {find && <Button variant="ghost" size="icon-xs" aria-label="Clear search" className="text-muted-foreground" onClick={() => setFind("")}><X /></Button>}
          <TabMenu tab={tab} tabs={w.tabs} total={w.total} exalted={w.exalted} onPick={(id) => { setTab(id); setAll(false); }} />
        </div>
        {rows.map((i) => <StashRow key={i.tab + i.code} i={i} exalted={w.exalted} editing={editing} />)}
        {!rows.length && (find
          ? (
            <div className="flex h-11 items-center gap-3 pr-1 pl-2.75 text-sm text-muted-foreground">
              <span className="min-w-0 flex-1 truncate">No “{find}” {tab ? "in this tab" : "in your stash"}</span>
              <Button size="xs" variant="secondary" onClick={() => setAdding(find)}><Plus /> Add it</Button>
            </div>
          )
          : <p className="flex h-11 items-center pl-2.75 text-sm text-muted-foreground">This tab is empty</p>)}
        {items.length > SHOWN && <button className="h-8.5 w-full rounded-lg text-[13px] text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/80" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${items.length} items`}</button>}
      </section>
      <p className="px-2.25 pt-3 text-xs text-muted-foreground">Gear, maps and normal tabs aren't counted.</p>
      {dialog}
    </Shell>
  );
}

type Tab = { id: string; label: string; value: number };

function TabMenu({ tab, tabs, total, exalted, onPick }: { tab?: string; tabs: Tab[]; total: number; exalted: number | null; onPick: (id?: string) => void }) {
  const item = "flex h-8.5 cursor-pointer items-center gap-2.5 rounded-[7px] px-2.25 outline-none data-highlighted:bg-white/9 data-[state=checked]:bg-white/9";
  const now = tabs.find((t) => t.id === tab);
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger className="flex h-8 shrink-0 items-center gap-1.75 rounded-lg bg-white/7 pr-2 pl-2.5 text-[13px] font-medium shadow-[inset_0_0_0_1px_rgb(255_255_255/0.18)] outline-none hover:bg-white/11 focus-visible:ring-2 focus-visible:ring-ring/80">
        {now ? <ItemIcon code={faceOf(now.id)} className="size-4.5" /> : <List className="size-3.75" />}{now?.label ?? "All tabs"}<ChevronDown className="size-3.5 text-muted-foreground" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={6} className="float z-50 w-58 animate-in rounded-xl p-1.25 text-[13px] font-medium duration-100 fade-in-0 zoom-in-98">
          <DropdownMenu.RadioGroup value={tab ?? ""} onValueChange={(v) => onPick(v || undefined)}>
            <DropdownMenu.RadioItem value="" className={item}><List className="size-4.5 p-px" /><span className="flex-1">All tabs</span><Amount v={total} exalted={exalted} tone="quiet" className="-mr-1" /></DropdownMenu.RadioItem>
            <DropdownMenu.Separator className="mx-1 my-1.25 h-px bg-white/8" />
            {tabs.map((t) => (
              <DropdownMenu.RadioItem key={t.id} value={t.id} className={item}>
                {t.id === BY_HAND ? <Plus className="size-4.5 p-px" /> : <ItemIcon code={faceOf(t.id)} className="size-4.5" />}
                <span className="flex-1">{t.label}</span><Amount v={t.value} exalted={exalted} tone="quiet" className="-mr-1" />
              </DropdownMenu.RadioItem>
            ))}
          </DropdownMenu.RadioGroup>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

function StashRow({ i, exalted, editing }: { i: Held; exalted: number | null; editing: boolean }) {
  const [edit, setEdit] = useEditing<true>();
  const c = i.count;
  const ask = c.check && !edit;
  const own = i.tab === BY_HAND;
  return (
    <div className={cn("group flex h-11 items-center gap-2.75 rounded-lg pr-2.25 pl-1.5 text-sm font-medium hover:bg-accent", edit && "bg-accent")}>
      <Tile code={i.code} />
      <div className="min-w-0 flex-1 leading-tight">
        <div className="truncate">{i.name}</div>
        <div className="flex h-4.5 items-center text-xs font-normal text-muted-foreground">
          {ask ? <span className="truncate text-warn">{question(c)}</span>
            : <span className="flex truncate">{c.n === null ? "?" : <>{c.rounded && "≈"}{c.n.toLocaleString("en-US")}{i.each !== null && c.n > 1 && <span className="ml-1 flex">× <Amount v={i.each} exalted={exalted} tone="quiet" className="ml-1" /></span>}</>}{own && <span className="ml-1">added by you</span>}</span>}
        </div>
      </div>
      {edit ? (
        <CountEditor name={i.name} fields={[{ id: "n", label: "How many", n: c.n }]} onSave={(_, n) => { if (n !== c.n || c.check || c.rounded) put(i.tab, i.code, n); }} onCancel={() => setEdit(undefined)} />
      ) : ask ? (
        <CheckCount c={c} name={i.name} onYes={(n) => put(i.tab, i.code, n)} onEdit={() => setEdit(true)} />
      ) : (
        <>
          <div className={cn("flex gap-1.5", !editing && "-mr-2.75 w-0 overflow-hidden opacity-0 group-focus-within:mr-0 group-focus-within:w-auto group-focus-within:overflow-visible group-focus-within:opacity-100 group-hover:mr-0 group-hover:w-auto group-hover:overflow-visible group-hover:opacity-100")}>
            <Button variant="secondary" size="xs" aria-label={`Edit ${i.name}`} onClick={() => setEdit(true)}>Edit</Button>
            {own && <Button variant="secondary" size="xs" aria-label={`Remove ${i.name}`} onClick={() => put(i.tab, i.code, 0)}>Remove</Button>}
          </div>
          <span className="min-w-19.5 text-right"><Worth v={i.value} exalted={exalted} old={i.old} /></span>
        </>
      )}
    </div>
  );
}

/** For items outside the scanned tabs. Type a name, then how many. */
function AddItem({ start, known, onDone }: { start: string; known: { code: string; name: string }[]; onDone: () => void }) {
  const { state, layout } = useApp();
  const [find, setFind] = useState(start);
  const [at, setAt] = useState(0);
  const [count, setCount] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const price = (code: string) => state.session.prices[code]?.div ?? 0;
  // names that start with it, then words that do, then the most valuable
  const rank = (name: string) => { const n = name.toLowerCase(), f = find.trim().toLowerCase(); return n.startsWith(f) ? 0 : n.includes(` ${f}`) ? 1 : 2; };
  const found = find.trim() ? known.filter((i) => matches(i.name, find.trim())).sort((a, b) => rank(a.name) - rank(b.name) || price(b.code) - price(a.code)).slice(0, 6) : [];
  const item = found[Math.min(at, found.length - 1)];
  const info = (code: string) => ({
    tab: layout.find((t) => t.items.some((i) => i.code === code && !i.guest))?.label,
    scanned: Object.entries(state.stash).reduce((t, [id, h]) => t + (id === BY_HAND ? 0 : (h.counts[code]?.n ?? 0)), 0),
    own: state.stash[BY_HAND]?.counts[code]?.n ?? 0,
  });
  const n = Number(count);
  const now = item && info(item.code);
  const move = (e: React.KeyboardEvent) => {
    const by = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (!by || !found.length) return;
    e.preventDefault();
    setAt((Math.min(at, found.length - 1) + by + found.length) % found.length);
  };
  const save = () => {
    if (!item || !n) return;
    put(BY_HAND, item.code, n);
    onDone();
  };
  return (
    <Dialog.Root open onOpenChange={(o) => { if (!o) onDone(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 animate-in bg-[#060607]/72 duration-150 fade-in-0" />
        <Dialog.Content
          aria-describedby={undefined}
          className="float fixed top-[max(4rem,18vh)] left-1/2 z-50 w-[min(27.5rem,calc(100vw-2.5rem))] -translate-x-1/2 animate-in overflow-hidden rounded-[14px] px-1.5 text-sm duration-150 fade-in-0 slide-in-from-top-2"
          onOpenAutoFocus={(e) => { e.preventDefault(); search.current?.focus(); }}
          onKeyDown={move}
        >
          <Dialog.Title className="sr-only">Add an item</Dialog.Title>
          <div className="-mx-1.5 mb-1.5 flex h-13.5 items-center gap-2.5 border-b border-white/7 pr-2.5 pl-4">
            <Search className="size-4 shrink-0 text-muted-foreground" />
            <input ref={search} aria-label="Item to add" placeholder="Which item?" className="h-full min-w-0 flex-1 bg-transparent text-base caret-gold outline-none placeholder:text-[#96969d]" value={find} onChange={(e) => { setFind(e.target.value); setAt(0); }} onKeyDown={(e) => { if (e.key === "Enter" && item) { e.preventDefault(); field.current?.focus(); } }} />
            <Button variant="secondary" size="xs" onClick={onDone}>Close</Button>
          </div>
          {found.map((i) => {
            const on = i === item;
            const x = info(i.code);
            return (
              <div key={i.code} className={cn("relative flex h-11 items-center gap-2.75 rounded-lg pr-2.25 pl-1.5 font-medium", on ? "bg-white/9" : "hover:bg-white/5")}>
                <button className="absolute inset-0 rounded-lg outline-none" tabIndex={-1} aria-label={`Choose ${i.name}`} onClick={() => { setAt(found.indexOf(i)); setTimeout(() => field.current?.focus()); }} />
                <Tile code={i.code} />
                <div className="pointer-events-none min-w-0 flex-1 leading-tight">
                  <div className="truncate">{i.name}</div>
                  <div className="mt-0.5 truncate text-xs font-normal text-muted-foreground">{[x.tab, x.scanned > 0 && `${x.scanned.toLocaleString("en-US")} scanned`, x.own > 0 && `${x.own.toLocaleString("en-US")} added by you`].filter(Boolean).join(", ")}</div>
                </div>
                {on && (
                  <label className="relative flex items-center gap-2.75 text-[12.5px] font-normal text-[#b0b0b6]">
                    How many?
                    <input
                      ref={field}
                      inputMode="numeric"
                      aria-label={`${i.name}, how many`}
                      className="h-7 rounded-[7px] bg-background text-center text-sm font-semibold text-foreground shadow-[inset_0_0_0_1px_rgb(255_255_255/0.15)] outline-none focus:shadow-[inset_0_0_0_1.5px_var(--gold)]"
                      style={{ width: Math.max(46, 18 + count.length * 9) }}
                      value={count}
                      onChange={(e) => setCount(e.target.value.replace(/\D/g, "").slice(0, 7))}
                      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); save(); } }}
                    />
                  </label>
                )}
              </div>
            );
          })}
          {!found.length && <p className="px-2.5 py-2.5 text-[13px] leading-relaxed text-muted-foreground">{find.trim() ? "No item with that name. " : "For items you keep outside the scanned tabs. "}You can add anything that fits in the six special tabs, but not gear or maps.</p>}
          {item && now && (
            <div className="-mx-1.5 mt-1.5 flex min-h-12.5 items-center gap-3 border-t border-white/7 py-2 pr-2.5 pl-4 text-[13px] text-[#b0b0b6]">
              <span className="min-w-0 flex-1">
                {!n ? "Only count what isn't in a scanned tab."
                  : now.own ? `Replaces the ${now.own.toLocaleString("en-US")} you added before.`
                  : now.scanned ? `Adds ${n.toLocaleString("en-US")} to the ${now.scanned.toLocaleString("en-US")} already scanned.`
                  : "Stays until you change or remove it."}
              </span>
              <Button size="sm" disabled={!n} onClick={save}>{now.own ? <><Check className="size-3.5" /> Save</> : `Add${n ? ` ${n.toLocaleString("en-US")}` : ""}`}<CornerDownLeft className="size-3.5 opacity-60" /></Button>
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
