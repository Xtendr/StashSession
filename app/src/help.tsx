import { invoke } from "@tauri-apps/api/core";
import { ChevronRight } from "lucide-react";
import { useState } from "react";
import { Shell, useApp } from "@/components/shell";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Line, Section } from "./settings";

export type Topic = "key" | "stash" | "number" | "price" | "sessions" | "hourly" | "maps" | "average" | "feed";

/** Answers, with the button that does something about it. `topic` is the one to open first. */
export function HelpPage({ topic, onBack, onGuide }: { topic?: Topic; onBack: () => void; onGuide: () => void }) {
  const { state, go } = useApp();
  const [open, setOpen] = useState(topic);
  const { scanKey } = state.settings;
  const settings = (label: string) => <Button variant="secondary" size="sm" onClick={() => go("settings")}>{label}</Button>;
  const again = <Button variant="secondary" size="sm" onClick={() => { go("session"); invoke("setup", { on: true }); }}>Set up again</Button>;
  const answer = (id: Topic, title: string, body: React.ReactNode, action?: React.ReactNode) => (
    <div>
      <button className="flex h-11 w-full items-center gap-2.5 rounded-lg px-2.25 text-left text-sm font-medium outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/80" aria-expanded={open === id} onClick={() => setOpen(open === id ? undefined : id)}>
        <ChevronRight className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform", open === id && "rotate-90")} />{title}
      </button>
      {open === id && <div className="space-y-3 pr-2.25 pb-3 pl-8.25 text-[13px] leading-normal text-[#b9b9bf] [&_b]:font-semibold [&_b]:text-foreground">{body}{action}</div>}
    </div>
  );
  return (
    <Shell lead={<Button variant="secondary" size="sm" onClick={onBack}>Back</Button>}>
      <h1 className="px-2.25 pt-2.5 pb-4 text-[25px] leading-[1.16] font-semibold tracking-[-0.03em]">Help</h1>
      <Section title="Something isn't working">
        {answer("key", "The key does nothing", <Steps steps={[
          <>Set the game to <b>Windowed Fullscreen</b>.</>,
          <>On a laptop, hold <b>Fn</b> while you press {scanKey}.</>,
          "Still nothing? Another program may use the key, so choose a different one, such as Ctrl+Shift+S.",
        ]} />, settings("Change keys"))}
        {answer("stash", "The stash isn't found", <Steps steps={[
          "Open one of the six special tabs, with the whole stash window visible.",
          `Move the mouse off the stash and press ${scanKey} again.`,
          "New screen or resolution? Set up the stash position again.",
        ]} />, again)}
        {answer("number", "A number is wrong", <Steps steps={[
          <>Point at the item, click <b>Edit</b> and type the right number. <b>Ctrl+Z</b> takes it back.</>,
          "Nearly all of them wrong? Set up the stash position again.",
          "HDR hasn't been tested. If you use it, try the game without it.",
        ]} />, again)}
        {answer("price", "A price is missing or looks odd", <>
          <p>An item nobody traded in the last 12 hours has no price. Rarely traded items can have strange ones. A small clock marks a price that's older than the rest.</p>
          <p>If a price looks wrong, point at the item on the Session page and click <b>Leave out</b>. If they all do, check the league in Settings.</p>
        </>, settings("Open Settings"))}
      </Section>
      <Section title="How it works">
        {answer("sessions", "Before you play, after, and next time", <>
          <Steps steps={[
            <>Before you play, press {scanKey} on each tab.</>,
            <>Afterwards, put your loot in the stash and press {scanKey} on the same tabs.</>,
            <>Click <b>Finish session</b>. It's saved in History, and next time you begin with the first step again.</>,
          ]} />
          <p>Finished too early? Click <b>Continue</b> in History. The break isn't counted as playing time.</p>
          <p>Forgot to finish? After 3 hours without a scan, the app asks if you were away. For an older session, open it in History and click <b>Remove the long break</b>.</p>
        </>)}
        {answer("hourly", "How profit per hour is worked out", <p>Your profit divided by the time from your first scan to your last one, without breaks. It shows up after 10 minutes, because a shorter time says very little.</p>)}
        {answer("maps", "How maps are counted", <>
          <p>Turn on <b>Count maps</b> in Settings, and the app reads which areas you enter from the game's log file. Bosses, logbooks and trials count as a map too. The campaign doesn't.</p>
          <p>Profit per map is your profit divided by the maps before your last scan. Scan now and then while you play, and the Maps list shows what each part earned.</p>
        </>, settings("Open Settings"))}
        {answer("average", "How your average works", <>
          <p><b>This league</b> in History takes all your finished sessions in this league together. The session you're playing is added when you finish it. Profit per map shows after 10 maps, and profit per hour after an hour.</p>
          <p>The items are what your stash gained, so something you traded for counts too. Loot outside the scanned tabs isn't part of it.</p>
          <p>You can choose what you're farming on the Session page or for a finished session under <b>Days</b>. Then you also see which pays best. It says <b>too close to call</b> when one lucky item could have changed the order.</p>
        </>)}
        {answer("feed", "Where the prices come from", <>
          <p>Grinding Gear Games publishes what players traded, once an hour. The app uses the last 3 finished hours, so prices are always a little behind.</p>
          <p>A finished session keeps its prices, so old results don't change later.</p>
        </>)}
        <Line label="First-start guide"><Button variant="secondary" size="sm" onClick={onGuide}>Open guide</Button></Line>
      </Section>
      <section className="panel mb-2.5 p-1.25">
        <Line label="Still stuck?" hint="Opens GitHub in your browser. A screenshot of the tab helps."><Button variant="secondary" size="sm" onClick={() => invoke("report")}>Report a problem</Button></Line>
      </section>
    </Shell>
  );
}

const Steps = ({ steps }: { steps: React.ReactNode[] }) => (
  <ol className="space-y-1.75">
    {steps.map((s, i) => <li key={i} className="flex gap-2.25"><span className="w-2.25 shrink-0 font-semibold text-gold">{i + 1}</span><span>{s}</span></li>)}
  </ol>
);
