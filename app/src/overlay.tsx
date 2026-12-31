import { Check, TriangleAlert } from "lucide-react";
import { Amount, ItemIcon } from "@/components/amount";
import { Kbd } from "@/components/shell";
import { Kept, useCountUp } from "@/components/totals";
import { div, duration, faceOf, mapCount, hasGains, summarise, useStore, type Layout, type Session } from "@/lib/data";
import { cn } from "@/lib/utils";

export function Overlay() {
  const { state, layout, notice } = useStore();
  const s = state && layout.length ? summarise(state.session, layout) : undefined;
  const total = useCountUp(s?.total ?? 0, state?.session.started ?? 0);
  if (!state || !s) return null;
  const { settings, session, ready } = state;
  const running = hasGains(session);
  const done = Object.keys(session.tabs).length;
  const key = <Kbd>{settings.scanKey}</Kbd>;
  const scan = notice?.tab ? layout.find((t) => t.id === notice.tab) : undefined;
  const line = "mt-2.25 flex items-center gap-1.5";
  const checks = s.checks > 0 && <p className={cn(line, "font-medium text-warn")}><TriangleAlert className="size-3.75 shrink-0" /> {s.checks === 1 ? "1 number" : `${s.checks} numbers`} to check in the app</p>;
  const group = s.groups.find((g) => g.id === scan?.id);

  return (
    <div className={cn("flex h-full p-4", settings.overlayCorner.startsWith("top") ? "items-start" : "items-end", settings.overlayCorner.endsWith("right") ? "justify-end" : "justify-center")}>
      <div className="hud w-62 rounded-[13px] px-3.5 py-3.25 text-[13px] text-[#d0c4b0]">
        {!ready ? (
          <p className="leading-relaxed">Open your stash and press {key} to set up.</p>
        ) : !running ? (
          <>
            <p className="font-semibold text-gold-bright">{done === layout.length ? "You can go play now" : "Scan each tab before you play"}</p>
            <Tabs layout={layout} on={(id) => !!session.tabs[id]} />
            {!notice && <p className="mt-2.25">{done === layout.length ? <>Press {key} on them again after</> : done ? <>Press {key} on the next one, or go play</> : <>Press {key} on the first one</>}</p>}
          </>
        ) : (
          <>
            <div className="flex items-center gap-2.25">
              <ItemIcon code="CurrencyModValues" className="size-7.5" />
              <span className="text-[27px] leading-none font-semibold tracking-[-0.035em] text-gold-bright">{div(total).replace("-", "−")}</span>
              <span className="ml-auto">{s.checks ? "not final yet" : s.perHour === null ? (s.ms < 60_000 ? "" : `${duration(s.ms)} played`) : `${div(s.perHour)} per hour`}</span>
            </div>
            <Kept s={s} className="mt-2.75 h-1.25" />
            {!notice && !s.checks && <p className={cn(line, "justify-between")}><span>{div(s.gained)} gained</span><span>{div(s.spent)} spent</span></p>}
            {!notice && !s.checks && s.maps.perMap !== null && <p className="mt-1 flex justify-between gap-2"><span className="truncate">{session.strategy ? mapCount(s.maps.count).replace(" ", ` ${session.strategy.name} `) : mapCount(s.maps.count)}</span><span className="shrink-0">{div(s.maps.perMap)} per map</span></p>}
          </>
        )}
        {scan ? (
          <>
            <p className={cn(line, "font-medium text-gain")}>
              <Check className="size-3.75 shrink-0" />{scan.label} {session.tabs[scan.id]?.scans === 1 ? "saved" : "scanned"}
              {running && group && group.scans > 1 && <Amount v={group.value} exalted={s.exalted} className="ml-auto" />}
            </p>
            {!!notice?.unknown && <p className={cn(line, "text-warn")}>{notice.unknown === 1 ? "1 item wasn't" : `${notice.unknown} items weren't`} recognised and not counted.</p>}
            {running && <Tabs layout={rescan(layout, session)} on={(id) => session.tabs[id].scans > 1} />}
          </>
        ) : notice && <p className={cn(line, "leading-snug", notice.kind === "warn" ? "text-warn" : "text-gain")}>{notice.text}</p>}
        {(!notice || scan) && checks}
        {!!state.gap && (!notice || scan) && <p className={cn(line, "font-medium text-warn")}><TriangleAlert className="size-3.75 shrink-0" /> Were you away? See the app</p>}
      </div>
    </div>
  );
}

/** After playing, only the tabs with a start count matter. */
const rescan = (layout: Layout, s: Session) => layout.filter((t) => s.tabs[t.id]);

/** One picture per tab, dim until it's scanned. */
function Tabs({ layout, on }: { layout: Layout; on: (id: string) => boolean }) {
  return (
    <div className="mt-2.5 flex items-center gap-1.25">
      {layout.map((t) => <ItemIcon key={t.id} code={faceOf(t.id)} className={cn("size-5", !on(t.id) && "opacity-30 grayscale")} />)}
      <span className="ml-auto text-xs">{layout.filter((t) => on(t.id)).length} of {layout.length}</span>
    </div>
  );
}
