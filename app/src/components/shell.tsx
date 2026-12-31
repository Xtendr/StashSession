import { getCurrentWindow } from "@tauri-apps/api/window";
import { invoke } from "@tauri-apps/api/core";
import { Activity, Clock, Minus, Package, SlidersHorizontal, Square, TriangleAlert, X } from "lucide-react";
import { createContext, useContext, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import type { Layout, Notice, State } from "@/lib/data";
import { cn } from "@/lib/utils";
import type { Topic } from "@/help";

export type Page = "session" | "stash" | "history" | "settings";
const TABS = [["session", "Session", Activity], ["stash", "Stash", Package], ["history", "History", Clock], ["settings", "Settings", SlidersHorizontal]] as const;

/** What every page needs. */
export type App = { state: State; layout: Layout; notice?: Notice; page?: Page; go: (p: Page) => void; /** History with this league's averages, or only what you farmed. */ details: (id?: string) => void; help: (topic?: Topic) => void };
export const AppContext = createContext<App>(null!);
export const useApp = () => useContext(AppContext);

export function Kbd({ children, className }: { children: React.ReactNode; className?: string }) {
  return <kbd className={cn("inline-grid h-5 min-w-5 place-items-center rounded-[5px] bg-white/8 px-1.25 align-[1px] font-sans text-[11.5px] leading-none font-medium text-foreground/80 shadow-[inset_0_0_0_1px_rgb(255_255_255/0.05)]", className)}>{children}</kbd>;
}

/** Replaces the Windows title bar: drag it to move the window, double-click to maximise. */
function Header() {
  const w = getCurrentWindow();
  const { page, go } = useApp();
  const win = "size-8 rounded-lg text-muted-foreground hover:text-foreground";
  return (
    <header data-tauri-drag-region className="flex h-13 shrink-0 items-center gap-0.5 pr-2 pl-2.5">
      {page ? (
        <nav className="flex gap-0.5" aria-label="Pages">
          {TABS.map(([id, label, Icon]) => (
            <button
              key={id}
              aria-current={page === id ? "page" : undefined}
              className={cn("flex h-7.5 items-center gap-1.5 rounded-full px-2.75 text-[13px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring/80 min-[470px]:pl-2.25", page === id ? "tab-on text-foreground" : "text-muted-foreground hover:text-foreground")}
              onClick={() => go(id)}
            >
              <Icon className="size-3.75 max-[469px]:hidden" strokeWidth={1.75} />{label}
            </button>
          ))}
        </nav>
      ) : <h1 className="pointer-events-none pl-2 text-[13px] font-semibold">Stash Session</h1>}
      <span className="pointer-events-none flex-1" />
      <Button variant="ghost" size="icon" className={win} aria-label="Minimise" onClick={() => w.minimize()}><Minus /></Button>
      <Button variant="ghost" size="icon" className={win} aria-label="Maximise" onClick={() => w.toggleMaximize()}><Square className="size-3" /></Button>
      <Button variant="ghost" size="icon" className={cn(win, "hover:bg-destructive/80!")} aria-label="Close" onClick={() => w.close()}><X /></Button>
    </header>
  );
}

/** How long "Undo" is offered by name. Ctrl+Z keeps working after that. */
const OFFER = 15_000;

function useUndo() {
  const { state, layout } = useApp();
  const u = state.undo;
  const [, tick] = useState(0);
  const left = u ? u.at + OFFER - Date.now() : 0;
  useEffect(() => {
    if (left <= 0) return;
    const t = setTimeout(() => tick((n) => n + 1), left);
    return () => clearTimeout(t);
  }, [u?.at, left > 0]);
  const has = !!u;
  useEffect(() => {
    if (!has) return;
    const on = (e: KeyboardEvent) => {
      if (!e.ctrlKey || e.shiftKey || e.altKey || e.code !== "KeyZ" || e.target instanceof HTMLInputElement) return;
      e.preventDefault();
      invoke("undo");
    };
    addEventListener("keydown", on);
    return () => removeEventListener("keydown", on);
  }, [has]);
  if (!u || left <= 0) return undefined;
  const name = layout.flatMap((t) => t.items).find((i) => i.code === u.code)?.name ?? "Item";
  return { leave: `${name} left out`, count: `${name} counted again`, change: `${name} changed`, confirm: `${name} confirmed`, add: `${name} added`, remove: `${name} removed`, finish: "Session saved in History", restart: "Starting counts cleared", split: "Earlier session saved in History", away: "Break left out", played: "Counted as playing time" }[u.kind];
}

type ShellProps = {
  children: React.ReactNode;
  /** A button that stays bottom left, whatever there is to report. */
  lead?: React.ReactNode;
  /** Bottom left when there's nothing to report. */
  status?: React.ReactNode;
  /** A key reminder, which makes room for messages. */
  hint?: React.ReactNode;
  actions?: React.ReactNode;
  wide?: boolean;
};

/** The frame around every page: tabs on top, one bar with status and actions at the bottom. */
export function Shell({ children, lead, status, hint, actions, wide }: ShellProps) {
  const { state, page, go, help, ...app } = useApp();
  const offer = useUndo();
  const undone = page && page !== "settings" ? offer : undefined;
  // whichever happened last: the scan message or what you just did
  const notice = undone && state.undo!.at > (app.notice?.at ?? 0) ? undefined : app.notice;
  return (
    <div className="app flex h-full flex-col">
      <Header />
      <main className="min-h-0 flex-1 overflow-y-auto pr-0.5 pb-3 pl-3 [scrollbar-gutter:stable]">
        <div className={cn("mx-auto min-h-full", wide ? "max-w-300" : "max-w-2xl")}>
          {page && page !== "settings" && state.keyErrors.length > 0 && (
            <button className="panel panel-warn mb-2.5 flex w-full items-center gap-2.5 p-3 text-left text-[13px] text-warn" onClick={() => go("settings")}>
              <TriangleAlert className="size-4 shrink-0" />
              {state.keyErrors.join(" and ")} {state.keyErrors.length > 1 ? "are" : "is"} used by another program. Click to choose another key.
            </button>
          )}
          {children}
        </div>
      </main>
      <footer className="bar relative z-10 shrink-0 pr-3 pb-2.5 pl-4.5">
        <div className="flex min-h-11.5 items-center gap-2.5 text-[13px] text-muted-foreground">
          {lead}
          <div className={cn("min-w-0 flex-1 py-1.5 leading-snug", notice?.kind === "warn" && "text-warn", notice?.kind === "ok" && "text-gain")} aria-live="polite">
            {notice?.text ?? undone ?? (state.priceError && page ? <span className="text-warn">Couldn't update prices. Trying again in a few minutes.</span> : status)}
          </div>
          {!notice && undone ? (
            <Button variant="ghost" size="sm" className="gap-1.75 px-2" onClick={() => invoke("undo")}>Undo <Kbd>Ctrl Z</Kbd></Button>
          ) : notice?.help && page ? <Button variant="secondary" size="sm" onClick={() => help(notice.help)}>Get help</Button> : !notice && hint}
          {actions && <><span aria-hidden="true" className="h-4 w-px bg-white/12" />{actions}</>}
        </div>
        <p className="text-[11px] tracking-tight text-[#8b8b92] min-[460px]:tracking-normal">This product isn't affiliated with or endorsed by Grinding Gear Games in any way.</p>
      </footer>
    </div>
  );
}
