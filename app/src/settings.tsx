import { invoke } from "@tauri-apps/api/core";
import { useState } from "react";
import { Toggle } from "@/components/toggle";
import { Shell, useApp } from "@/components/shell";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { when } from "@/lib/data";
import { readCost } from "@/lib/league";
import { cn } from "@/lib/utils";

const CORNERS = [
  ["top-center", "Top middle", "top-0 right-10"], ["top-right", "Top right", "top-0 right-0"],
  ["bottom-center", "Bottom middle", "bottom-0 right-10"], ["bottom-right", "Bottom right", "right-0 bottom-0"],
] as const;

/** What a map costs you, taken off for each one. */
function BuyMaps() {
  const { buyMaps, mapCost } = useApp().state.settings;
  const [text, setText] = useState(mapCost ? String(mapCost) : "");
  const cost = readCost(text);
  const save = () => { if (cost !== null && cost !== mapCost) invoke("set_map_cost", { on: true, cost }); };
  return (
    <>
      <Line label="I buy my maps" hint={buyMaps ? "Taken off your profit for each map" : "Off, so maps cost you nothing"}><Toggle label="I buy my maps" on={buyMaps} onChange={(on) => invoke("set_map_cost", { on, cost: cost ?? mapCost })} /></Line>
      {buyMaps && (
        <>
          <Line label="What you pay per map" hint={cost === null ? "Use a number, like 0.25" : "Waystone and tablets together"}>
            <span className="flex items-center gap-2 text-xs font-normal text-muted-foreground">
              <input inputMode="decimal" aria-label="What you pay per map, in Divine" aria-invalid={cost === null} placeholder="0" maxLength={9} className="h-7 w-18 rounded-[7px] bg-background px-2 text-center text-sm font-semibold text-foreground shadow-[inset_0_0_0_1px_rgb(255_255_255/0.15)] outline-none placeholder:font-normal focus:shadow-[inset_0_0_0_1.5px_var(--gold)] aria-invalid:shadow-[inset_0_0_0_1.5px_var(--warn)]" value={text} onChange={(e) => setText(e.target.value)} onBlur={save} onKeyDown={(e) => { if (e.key === "Enter") save(); }} />
              div
            </span>
          </Line>
          <p className="px-2.25 pt-1 pb-2 text-[13px] leading-relaxed text-pretty text-[#b9b9bf]">Leave out maps you buy during a session with currency from a scanned tab. That is already taken off. Finished sessions don't change.</p>
        </>
      )}
    </>
  );
}

export function SettingsPage({ onHelp }: { onHelp: () => void }) {
  const { state } = useApp();
  const [privacy, setPrivacy] = useState(false);
  const s = state.settings;
  return (
    <Shell status="Changes are saved right away">
      <Section title="Help">
        <Line label="Something not working?" hint="Also how profit and prices are worked out"><Button variant="secondary" size="sm" onClick={onHelp}>Open help</Button></Line>
      </Section>
      <Section title="Keys"><Keys /></Section>
      <Section title="Overlay">
        <Line label="Overlay in the game">
          <Toggle label="Overlay in the game" on={s.overlayOn} onChange={(on) => invoke("show_overlay", { on })} />
        </Line>
        <Line label="Position" hint={CORNERS.find((c) => c[0] === s.overlayCorner)?.[1]}>
          <span className="relative my-1 block h-14 w-29 overflow-hidden rounded-[7px] bg-background shadow-[inset_0_0_0_1px_rgb(255_255_255/0.15)]" role="group" aria-label="Overlay position">
            {CORNERS.map(([corner, label, spot]) => {
              const on = corner === s.overlayCorner;
              return (
                <button key={corner} aria-label={label} aria-pressed={on} className={cn("group/spot absolute flex h-7 w-10 p-1.25 outline-none", corner.startsWith("bottom") && "items-end", spot)} onClick={() => invoke("set_corner", { corner })}>
                  <span className={cn("h-3 w-full rounded-[3px] group-focus-visible/spot:ring-2 group-focus-visible/spot:ring-ring", on ? "bg-gold" : "bg-white/12 group-hover/spot:bg-white/25")} />
                </button>
              );
            })}
          </span>
        </Line>
      </Section>
      <Section title="Maps"><CountMaps /></Section>
      <Section title="Start"><WithGame /></Section>
      <Section title="Prices">
        <Line label="League">
          {state.leagues.length ? (
            <Select value={s.league ?? ""} onValueChange={(league) => invoke("set_league", { league })}>
              <SelectTrigger size="sm" className="max-w-60 rounded-lg border-0 bg-white/7 text-[13px] font-medium shadow-[inset_0_0_0_1px_rgb(255_255_255/0.18)] data-[size=sm]:h-7.5 dark:bg-white/7 dark:hover:bg-white/11" aria-label="League"><SelectValue /></SelectTrigger>
              <SelectContent>{state.leagues.map((l) => <SelectItem key={l} value={l}>{l}</SelectItem>)}</SelectContent>
            </Select>
          ) : <span className="text-[13px] text-muted-foreground">Getting leagues…</span>}
        </Line>
        <Line label="Last updated" hint="From the public trade feed, every hour">
          <span className={cn("text-[13px]", state.priceError ? "text-warn" : "text-muted-foreground")}>{state.priceTime ? when(state.priceTime * 1000) : state.priceError ? "Couldn't get prices" : "Getting prices…"}</span>
        </Line>
      </Section>
      <Section title="Stash">
        <Line label="Stash position" hint="Do this again after changing resolution"><Button variant="secondary" size="sm" onClick={() => invoke("setup", { on: true })}>Set up again</Button></Line>
      </Section>
      <Section title="About">
        <Line label="Privacy" hint="Pictures are thrown away after reading"><Button variant="secondary" size="sm" aria-expanded={privacy} onClick={() => setPrivacy(!privacy)}>{privacy ? "Show less" : "Read more"}</Button></Line>
        {privacy && <p className="px-2.25 pt-1 pb-2.5 text-[13px] leading-relaxed text-[#b9b9bf]">The app takes one picture of your screen each time you press {s.scanKey}, reads the stash numbers from it and then discards it. {s.countMaps && "It also reads the areas you entered from the game's log file. "}Nothing is sent anywhere. The only thing it downloads is the public price list from Grinding Gear Games.</p>}
        <Line label="Version"><span className="text-[13px] text-muted-foreground">{state.version}</span></Line>
      </Section>
    </Shell>
  );
}

export function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="panel mb-2.5 p-1.25">
      <h2 className="flex h-8.5 items-center px-2.25 text-[13px] font-medium text-muted-foreground">{title}</h2>
      {children}
    </section>
  );
}

export function Line({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-11 items-center justify-between gap-3 pr-2 pl-2.25 text-sm font-medium">
      <div className="leading-tight">
        {label}
        {hint && <div className="mt-0.5 text-xs font-normal text-muted-foreground">{hint}</div>}
      </div>
      {children}
    </div>
  );
}

/** Opening together with the game. */
function WithGame() {
  const on = useApp().state.settings.withGame;
  const [error, setError] = useState<string>();
  const set = (v: boolean) => invoke("set_with_game", { on: v }).then(() => setError(undefined), (m) => setError(String(m)));
  return (
    <>
      <Line label="Open with Path of Exile 2" hint={on ? "Opens behind the game when the game starts" : "Off, so you open the app yourself"}><Toggle label="Open with Path of Exile 2" on={on} onChange={set} /></Line>
      {error ? <p className="px-2.25 pt-1 pb-2.5 text-[13px] leading-snug text-warn">{error}</p>
        : on && <p className="px-2.25 pt-1 pb-2.5 text-[13px] leading-relaxed text-[#b9b9bf]">A small helper starts with Windows and checks if the game is running. It has no window, doesn't read the game and never goes online. <b className="font-semibold text-foreground">Off</b> removes it.</p>}
    </>
  );
}

/** Counting maps with the game's log. */
function CountMaps() {
  const on = useApp().state.settings.countMaps;
  const [error, setError] = useState<string>();
  const run = (what: Promise<unknown>) => what.then(() => setError(undefined), (m) => setError(String(m)));
  return (
    <>
      <Line label="Count maps" hint={on ? "Shows profit per map and time in maps" : "Off, so profit per map isn't shown"}><Toggle label="Count maps" on={on} onChange={(v) => run(invoke("set_count_maps", { on: v }))} /></Line>
      {on && !error && <BuyMaps />}
      {error ? <div className="space-y-2.5 px-2.25 pt-1 pb-2.5"><p className="text-[13px] leading-snug text-warn">{error}</p><Button variant="secondary" size="sm" onClick={() => run(invoke("choose_log"))}>Choose file</Button></div>
        : on && <p className="px-2.25 pt-1 pb-2.5 text-[13px] leading-relaxed text-[#b9b9bf]">The game writes each area you enter to a log file. The app only uses those lines. The file also holds chat, which the app skips, and nothing leaves your computer.</p>}
    </>
  );
}

/** Both keys, on the setup screen and in Settings. */
export function Keys() {
  const { state } = useApp();
  const { scanKey, overlayKey } = state.settings;
  return (
    <>
      <KeyRow label="Scan stash" which="scan" value={scanKey} broken={state.keyErrors.includes(scanKey)} />
      <KeyRow label="Show or hide the overlay" which="overlay" value={overlayKey} broken={state.keyErrors.includes(overlayKey)} />
    </>
  );
}

function KeyRow({ label, which, value, broken }: { label: string; which: "scan" | "overlay"; value: string; broken: boolean }) {
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string>();
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!listening) return;
    e.preventDefault();
    if (["Control", "Shift", "Alt", "Meta"].includes(e.key)) return;
    setListening(false);
    if (e.key === "Escape") return;
    // what many laptops send for F keys unless Fn is held
    if (!e.code || /^(Audio|Media|Browser|Launch|Brightness)/.test(e.code)) return setError("That's a sound or media key on this keyboard. Hold Fn while you press it, or use something like Ctrl+Shift+S.");
    const base = e.code.replace(/^Key|^Digit/, "");
    const key = [e.ctrlKey && "Ctrl", e.altKey && "Alt", e.shiftKey && "Shift", base].filter(Boolean).join("+");
    invoke("set_key", { which, key }).then(() => setError(undefined), (m) => setError(String(m)));
  };
  const problem = error ?? (broken ? `${value} is used by another program. Choose another key.` : undefined);
  return (
    <div>
      <Line label={label}>
        <button
          className={cn("raised h-7.5 min-w-14 rounded-lg px-3 text-[13px] font-semibold outline-none hover:brightness-115 focus-visible:ring-2 focus-visible:ring-ring/80", listening && "text-gold")}
          aria-label={`${label}: ${value}. Change`}
          onClick={() => { setListening(true); setError(undefined); }}
          onKeyDown={onKeyDown}
          onBlur={() => setListening(false)}
        >
          {listening ? "Press a key" : value}
        </button>
      </Line>
      <p className={cn("px-2.25 text-[13px] leading-snug", (listening || problem) && "pb-2", listening ? "text-muted-foreground" : "text-warn")} aria-live="polite">
        {listening ? "Press the key you want. If nothing happens, your keyboard keeps that key for itself, so try Ctrl+Shift+S." : problem}
      </p>
    </div>
  );
}
