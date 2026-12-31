import { invoke } from "@tauri-apps/api/core";
import { ChevronRight } from "lucide-react";
import { useEffect, useState } from "react";
import { Amount, ItemIcon } from "@/components/amount";
import { Shell, useApp } from "@/components/shell";
import { Choice } from "@/components/toggle";
import { Hero, Stats } from "@/components/totals";
import { Button } from "@/components/ui/button";
import { byDay, clock, div, duration, faceOf, hasGains, mapCount, spent, type Day, type Session, type Summary } from "@/lib/data";
import { cn } from "@/lib/utils";
import { FarmPast, useLeague } from "./farming";
import { League } from "./league";
import { Groups } from "./lists";

/** Finished sessions, newest first. */
export function usePast() {
  const { state } = useApp();
  const [list, setList] = useState<Session[]>();
  useEffect(() => void invoke<Session[]>("past").then(setList), [state.pastCount, state.pastTurn]);
  return list;
}

const dayName = (d: Date) =>
  d.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: d.getFullYear() === new Date().getFullYear() ? undefined : "numeric" });

/** The break isn't counted as playing time. */
export function ContinueButton({ onDone }: { onDone?: () => void }) {
  return <Button variant="secondary" size="xs" onClick={() => invoke("continue_session").then(onDone)}>Continue</Button>;
}

/** `detail` when it's opened from the Session page. */
export function HistoryPage({ detail }: { detail?: { id?: string } }) {
  const { state, layout, go } = useApp();
  const past = usePast();
  const [open, setOpen] = useState<number>();
  const [view, setView] = useState<"days" | "league">(detail ? "league" : "days");
  const [farm, setFarm] = useState(detail?.id);
  const league = useLeague();
  const running = hasGains(state.session);
  const status = "Saved on this computer only";
  if (!past) return <Shell status={status}>{null}</Shell>;
  const days = byDay(running ? [state.session, ...past] : past, layout);
  if (!days.length)
    return (
      <Shell status={status}>
        <Hero label="History" title="Your finished sessions show up here" />
        <p className="px-2.25 text-sm text-muted-foreground">Click Finish session when you're done playing and it's saved here, with a total for each day.</p>
      </Shell>
    );
  const [top] = days;
  const today = top.key === new Date().toDateString();
  const rows = (d: Day) => d.sessions.map(({ session, sum }) => (
    <SessionRow
      key={session.started}
      session={session}
      sum={sum}
      now={session === state.session}
      open={open === session.started}
      onToggle={() => setOpen(open === session.started ? undefined : session.started)}
      action={!running && session === past[0] && <ContinueButton onDone={() => go("session")} />}
    />
  ));
  const choice = (
    <div className="mb-2.5 flex min-h-7.5 items-center justify-between gap-3">
      <Choice label="What to show" value={view} onChange={setView} options={[["days", "Days"], ["league", "This league"]]} />
    </div>
  );
  if (view === "league") return <Shell key={farm ?? "all"} status={running ? "This session is added when you finish it" : status}>{league && <League list={league} id={farm} onPick={setFarm} choice={choice} />}</Shell>;
  return (
    <Shell status={status}>
      {choice}
      <Hero label={dayName(top.date)} big={div(top.total)}>
        <Stats
          stats={[
            { value: String(top.sessions.length), label: top.sessions.length === 1 ? "session" : "sessions" },
            { value: duration(top.ms), label: "played" },
            ...(top.maps ? [{ value: String(top.maps), label: top.maps === 1 ? "map" : "maps" }] : []),
            ...(top.perHour === null ? [] : [{ value: div(top.perHour), label: "per hour", tip: { title: "Profit per hour", text: "Sessions under 10 minutes aren't part of this." } }]),
            ...(top.sessions.length === 1 ? [] : [{ value: div(Math.max(...top.sessions.map((x) => x.sum.total))), label: "best session" }]),
          ]}
        />
      </Hero>
      <section className="panel mb-2.5 p-1.25">
        <h2 className="flex h-8.5 items-center px-2.25 text-[13px] font-medium text-muted-foreground">{today ? "Today" : "Sessions"}</h2>
        {rows(top)}
      </section>
      {days.slice(1).map((d) => (
        <section key={d.key} className="panel mb-2.5 p-1.25">
          <h2 className="flex h-8.5 items-center px-2.25 text-[13px] font-medium text-muted-foreground">
            <span className="flex-1">{dayName(d.date)}{d.perHour !== null && `, ${div(d.perHour)} per hour`}</span>
            <Amount v={d.total} exalted={null} tone="gold" className="text-sm" />
          </h2>
          {rows(d)}
        </section>
      ))}
    </Shell>
  );
}

/** For sessions that ran on overnight. */
function LongBreak({ session, ms }: { session: Session; ms: number }) {
  const [long, setLong] = useState(0);
  useEffect(() => void invoke<number>("long_breaks", { started: session.started }).then(setLong), [session.started, ms]);
  if (!long) return null;
  return (
    <div className="flex items-center gap-2.75 pr-2.25 pb-1 pl-12.75 text-[13px] text-muted-foreground">
      <span className="min-w-0 flex-1">{duration(long)} without a scan</span>
      <button className="h-7 shrink-0 rounded-md px-1.5 font-medium text-foreground/85 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/80" onClick={() => invoke("leave_out_breaks", { started: session.started })}>Remove the long break</button>
    </div>
  );
}

type RowProps = { session: Session; sum: Summary; now: boolean; open: boolean; onToggle: () => void; action: React.ReactNode };

function SessionRow({ session, sum, now, open, onToggle, action }: RowProps) {
  const [all, setAll] = useState(false);
  const groups = sum.groups.filter((g) => g.scans > 1);
  return (
    <>
      <div className={cn("relative flex h-11 items-center gap-2.75 rounded-lg pr-2.25 pl-1.5 text-sm font-medium hover:bg-accent", open && "bg-accent")}>
        {/* the whole row opens it; Continue sits on top */}
        <button className="absolute inset-0 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring/80" aria-expanded={open} aria-label={`Session at ${clock(session.started)}`} onClick={onToggle} />
        <span className="pointer-events-none grid w-8.5 place-items-center text-muted-foreground"><ChevronRight className={cn("size-3.5 transition-transform", open && "rotate-90")} /></span>
        <span className="pointer-events-none min-w-0 flex-1 leading-tight">
          <span className="block truncate">{clock(session.started)}{session.strategy && <span className="ml-2 font-normal text-muted-foreground">{session.strategy.name}</span>}{now && <span className="ml-2 font-normal text-gain">Running now</span>}</span>
          <span className="mt-0.5 block text-xs font-normal text-muted-foreground">{duration(sum.ms)}{sum.perHour !== null && `, ${div(sum.perHour)} per hour`}{sum.maps.count > 0 && `, ${mapCount(sum.maps.count)}`}</span>
        </span>
        {action && <span className="relative">{action}</span>}
        <Amount v={sum.total} exalted={null} className="pointer-events-none min-w-19.5 text-right" />
      </div>
      {open && (
        <div className="pt-1 pb-2">
          <FarmPast session={session} />
          <LongBreak session={session} ms={sum.ms} />
          {sum.maps.perMap !== null && <p className="pb-1 pl-12.75 text-[13px] text-muted-foreground">{div(sum.maps.perMap)} per map, {spent(sum.maps.ms)} in maps</p>}
          {!groups.length ? <p className="py-1 pl-12.75 text-[13px] text-muted-foreground">Nothing changed in this session</p>
            : all ? <Groups groups={groups} exalted={sum.exalted} locked />
            : groups.map((g) => (
              <div key={g.id} className="flex h-7.5 items-center gap-2.75 pr-2.25 pl-1.5 text-[13px] text-muted-foreground">
                <span className="grid w-8.5 place-items-center"><ItemIcon code={faceOf(g.id)} className="size-5" /></span>
                <span className="flex-1">{g.label}</span>
                <Amount v={g.value} exalted={sum.exalted} tone="quiet" />
              </div>
            ))}
          {groups.length > 0 && <button className="ml-11.25 rounded-md px-1.5 py-1 text-[13px] font-medium text-foreground/85 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/80" onClick={() => setAll(!all)}>{all ? "Show only tabs" : "Show all items"}</button>}
        </div>
      )}
    </>
  );
}
