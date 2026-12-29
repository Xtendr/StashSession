import { invoke } from "@tauri-apps/api/core";
import { Check } from "lucide-react";
import { useState } from "react";
import { Amount, TabLines, Tile } from "@/components/amount";
import { AppContext, Kbd, Shell, useApp, type Page } from "@/components/shell";
import { Hero, Kept, Stats, Steps, useCountUp, type Stat } from "@/components/totals";
import { Button } from "@/components/ui/button";
import { clock, div, duration, faceOf, hasGains, summarise, useFresh, useStore, when } from "@/lib/data";
import { ContinueButton, HistoryPage, usePast } from "./history";
import { Checks, Groups } from "./lists";
import { SettingsPage } from "./settings";
import { Setup, Welcome } from "./setup";
import { StashPage } from "./stash";

export function Main() {
  const { state, layout, notice } = useStore();
  const [page, setPage] = useState<Page>("session");
  const [guide, setGuide] = useState(false);
  if (!state || !layout.length) return null;
  const first = state.setup || !state.ready || guide;
  return (
    <AppContext value={{ state, layout, notice, page: first ? undefined : page, go: setPage }}>
      {state.setup ? <Setup />
        : first ? <Welcome onClose={state.ready ? () => setGuide(false) : undefined} />
        : page === "stash" ? <StashPage />
        : page === "history" ? <HistoryPage />
        : page === "settings" ? <SettingsPage onGuide={() => setGuide(true)} />
        : hasGains(state.session) ? <Running /> : <Before />}
    </AppContext>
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
  const upTo = `Up to the last scan at ${clock(state.session.last)}`;
  const stats: Stat[] = [
    { value: div(s.gained), label: "gained" },
    { value: div(s.spent), label: "spent" },
    ...(s.perHour === null ? [] : [{ value: div(s.perHour), label: "per hour", title: upTo }]),
    { value: duration(s.ms), label: "played", title: upTo },
  ];
  return (
    <Shell
      wide
      status={<span className="flex items-center gap-2.25"><Dot />Last scan {when(state.session.last)}</span>}
      hint={<span className="flex items-center gap-1.75">Scan again <Kbd>{state.settings.scanKey}</Kbd></span>}
      actions={<Button size="sm" onClick={() => invoke("new_session")}>Finish session</Button>}
    >
      <Hero label={s.checks ? "Divine profit, not final yet" : "Divine profit"} big={div(total)}>
        <Kept s={s} className="mt-3.5" />
        <Stats stats={stats} />
      </Hero>
      <Checks s={s} fresh={fresh} />
      <Groups groups={s.groups} exalted={s.exalted} fresh={fresh} />
      <TabLines s={s} running className="px-3 pt-3 text-[13px]" />
    </Shell>
  );
}
