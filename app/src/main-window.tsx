import { invoke } from "@tauri-apps/api/core";
import { Check } from "lucide-react";
import { useState } from "react";
import { Amount, TabLines, Tile } from "@/components/amount";
import { AppContext, Kbd, Shell, useApp, type Page } from "@/components/shell";
import { Hero, Kept, Stats, Steps, useCountUp, type Stat } from "@/components/totals";
import { Term, Tips } from "@/components/tip";
import { Choice } from "@/components/toggle";
import { Button } from "@/components/ui/button";
import { cash, clock, div, duration, faceOf, hasGains, mapCount, spent, summarise, useFresh, useStore, when } from "@/lib/data";
import { FarmLine } from "./farming";
import { HelpPage, type Topic } from "./help";
import { ContinueButton, HistoryPage, usePast } from "./history";
import { Checks, Groups } from "./lists";
import { MapList } from "./map-list";
import { SettingsPage } from "./settings";
import { Setup, Welcome } from "./setup";
import { StashPage } from "./stash";

export function Main() {
  const { state, layout, notice, seen } = useStore(true);
  const [page, setPage] = useState<Page>("session");
  const [help, setHelp] = useState<{ topic?: Topic }>();
  const [detail, setDetail] = useState<{ id?: string }>();
  const [guide, setGuide] = useState(false);
  if (!state || !layout.length) return null;
  const first = state.setup || !state.ready || guide;
  return (
    <Tips><AppContext value={{ state, layout, notice, page: first ? undefined : help ? "settings" : page, go: (p) => { setHelp(undefined); setDetail(undefined); setPage(p); }, details: (id) => { setDetail({ id }); setPage("history"); }, help: (topic) => { seen(); setHelp({ topic }); } }}>
      {state.setup ? <Setup />
        : first ? <Welcome onClose={state.ready ? () => setGuide(false) : undefined} />
        : help ? <HelpPage key={help.topic} topic={help.topic} onBack={() => setHelp(undefined)} onGuide={() => setGuide(true)} />
        : page === "stash" ? <StashPage />
        : page === "history" ? <HistoryPage detail={detail} />
        : page === "settings" ? <SettingsPage onHelp={() => setHelp({})} />
        : hasGains(state.session) ? <Running /> : <Before />}
    </AppContext></Tips>
  );
}

/** Scanning the starting counts. */
function Before() {
  const { state, layout } = useApp();
  const s = summarise(state.session, layout);
  const fresh = useFresh(state.session);
  const done = Object.keys(state.session.tabs).length;
  const key = <Kbd>{state.settings.scanKey}</Kbd>;
  const all = done === layout.length;
  return (
    <Shell
      wide
      status={done ? <span className="flex items-center gap-2.25"><Dot />{done} of {layout.length} tabs saved</span> : "Nothing scanned yet"}
      hint={<span className="flex items-center gap-1.75">Scan {key}</span>}
      actions={done > 0 && <Button variant="secondary" size="sm" onClick={() => invoke("new_session")}>Start over</Button>}
    >
      <Hero label={all ? "Everything is saved" : "Before you play"} title={all ? "You can go play now" : <>Press <Kbd className="h-6.75 rounded-[7px] bg-black/35 px-2 text-[17px] text-gold-bright">{state.settings.scanKey}</Kbd> on each tab you want to track</>}>
        <Steps done={done} of={layout.length} />
      </Hero>
      <GapAsk />
      <Ask />
      <FarmLine />
      {done === 0 && <LastSession />}
      <Checks s={s} fresh={fresh} />
      <section className="panel mb-2.5 p-1.25 min-[860px]:grid min-[860px]:grid-cols-2">
        {layout.map((t) => {
          const scan = state.session.tabs[t.id];
          return (
            <div key={t.id} className="flex h-11 items-center gap-2.75 pr-2.25 pl-1.5 text-sm font-medium">
              <Tile code={faceOf(t.id)} />
              <span className="flex-1">{t.label}</span>
              {scan ? <span className="flex items-center gap-1.25 text-[13px] text-gain"><Check className="size-3.75" /> Saved {clock(scan.last_at)}</span> : <span className="text-[13px] font-normal text-muted-foreground">Not scanned</span>}
            </div>
          );
        })}
      </section>
      <section className="panel p-1.25">
        <h2 className="flex h-8.5 items-center px-2.25 text-[13px] font-medium">{all ? "When you're back" : "Then go play"}</h2>
        <p className="max-w-150 px-2.25 pb-2.5 text-sm leading-relaxed text-[#b9b9bf]">Put your loot in the stash afterwards and press {key} on the same tabs.{!all && " You can skip tabs you don't use."}</p>
      </section>
    </Shell>
  );
}

const Dot = () => <span className="size-1.75 shrink-0 rounded-full bg-gain" />;

/** After a long time without a scan, most likely a session nobody finished. */
function GapAsk() {
  const { state } = useApp();
  if (!state.gap) return null;
  const answer = (was: "new" | "away" | "playing") => invoke("answer_gap", { was });
  return (
    <section className="panel mb-2.5 py-2.75 pr-3 pl-3.5 text-sm">
      <p className="font-medium">Were you away?</p>
      <p className="mt-0.75 text-xs leading-relaxed text-muted-foreground">There was no scan for {duration(state.gap)}, so that isn't counted as playing time. A new session starts from your first scan after it.</p>
      <div className="mt-2.5 flex flex-wrap gap-2">
        <Button size="sm" onClick={() => answer("new")}>New session</Button>
        <Button variant="secondary" size="sm" onClick={() => answer("away")}>Continue without the break</Button>
        <Button variant="secondary" size="sm" onClick={() => answer("playing")}>I was playing</Button>
      </div>
    </section>
  );
}

/** Asked once, one at a time. Settings has the same switches. */
function Ask() {
  const { state, go } = useApp();
  const { askWithGame, askCountMaps } = state.settings;
  if (!askWithGame && !askCountMaps) return null;
  const [command, title, text] = askWithGame
    ? ["set_with_game", "Open with Path of Exile 2?", "The app is then ready when the game starts. You can change it in Settings."]
    : ["set_count_maps", "Count your maps?", "See your profit per map. The app reads which areas you enter from the game's log file."];
  // if it can't be turned on, Settings says why
  const answer = (on: boolean) => invoke(command, { on }).catch(() => go("settings"));
  return (
    <section className="panel mb-2.5 flex items-center gap-2.5 py-2.75 pr-3 pl-3.5 text-sm">
      <div className="min-w-0 flex-1 leading-tight">
        <p className="font-medium">{title}</p>
        <p className="mt-0.75 text-xs text-muted-foreground">{text}</p>
      </div>
      <Button variant="secondary" size="sm" onClick={() => answer(false)}>No thanks</Button>
      <Button size="sm" onClick={() => answer(true)}>Turn on</Button>
    </section>
  );
}

/** On the start screen: carry on with the last session instead of starting a new one. */
function LastSession() {
  const { layout } = useApp();
  const last = usePast()?.[0];
  if (!last) return null;
  return (
    <section className="panel mb-2.5 flex h-13.5 items-center gap-3 pr-3 pl-3.5 text-sm">
      <div className="min-w-0 flex-1 leading-tight">
        <p className="font-medium">Last session</p>
        <p className="mt-0.5 text-xs text-muted-foreground">{when(last.started)}</p>
      </div>
      <Amount v={summarise(last, layout).total} exalted={null} tone="gold" />
      <ContinueButton />
    </section>
  );
}

function Running() {
  const { state, layout } = useApp();
  const s = summarise(state.session, layout);
  const fresh = useFresh(state.session);
  const total = useCountUp(s.total, state.session.started);
  const [view, setView] = useState<"items" | "maps">("items");
  const { maps } = s;
  const both = state.settings.countMaps || maps.count > 0;
  const showMaps = both && view === "maps";
  const stats: Stat[] = [
    { value: div(s.gained), label: "gained" },
    { value: div(s.spent), label: "spent", tip: { title: "Spent", text: `What you used up since the start${s.costs > 0 ? `, and ${cash(s.costs, s.exalted)} for ${mapCount(maps.count)}` : ""}. It's already taken off your profit.` } },
    ...(s.perHour === null ? [] : [{ value: div(s.perHour), label: "per hour", tip: { title: "Profit per hour", text: `Your profit divided by the time from your first scan to your last one, at ${clock(state.session.last)}, without breaks.` } }]),
    ...(maps.perMap === null ? [] : [{ value: div(maps.perMap), label: "per map", tip: { title: mapCount(maps.count), text: `Your profit divided by the maps before your last scan. They took ${spent(Math.round(maps.ms / maps.count))} each on average.` } }]),
    { value: duration(s.ms), label: "played" },
  ];
  return (
    <Shell
      wide
      status={<span className="flex items-center gap-2.25"><Dot />Last scan {when(state.session.last)}</span>}
      hint={<span className="flex items-center gap-1.75">Scan again <Kbd>{state.settings.scanKey}</Kbd></span>}
      actions={<Button size="sm" onClick={() => invoke("new_session")}>Finish session</Button>}
    >
      <Hero label={s.checks ? <>Divine profit, <Term title="Not final yet" text={`${s.checks === 1 ? "1 number still needs" : `${s.checks} numbers still need`} checking. The profit can change when you answer ${s.checks === 1 ? "it" : "them"}.`}>not final yet</Term></> : "Divine profit"} big={div(total)}>
        <Kept s={s} className="mt-3.5" />
        <Stats stats={stats} />
      </Hero>
      <GapAsk />
      <Checks s={s} fresh={fresh} />
      <FarmLine s={s} />
      {both && (
        <div className="mb-2.5 flex min-h-7.5 items-center justify-between gap-3">
          <Choice label="What to list" value={view} onChange={setView} options={[["items", "Items"], ["maps", <>Maps <span className="ml-0.75 text-xs font-normal text-muted-foreground">{maps.count + maps.waiting.length}</span></>]]} />
          {showMaps && maps.count > 0 && <span className="pr-2.25 text-right text-[13px] leading-tight text-muted-foreground">{duration(maps.ms)} in maps, {spent(maps.rest)} outside</span>}
        </div>
      )}
      {showMaps ? <MapList maps={maps} exalted={s.exalted} /> : (
        <>
          <Groups groups={s.groups} exalted={s.exalted} fresh={fresh} />
          <TabLines s={s} running className="px-3 pt-3 text-[13px]" />
        </>
      )}
    </Shell>
  );
}
