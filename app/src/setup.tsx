import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { ShieldCheck, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Tile } from "@/components/amount";
import { Kbd, Shell, useApp } from "@/components/shell";
import { Hero } from "@/components/totals";
import { Button } from "@/components/ui/button";
import { faceOf } from "@/lib/data";
import { cn } from "@/lib/utils";
import { Keys, Section } from "./settings";

function NumberedSteps({ steps }: { steps: React.ReactNode[] }) {
  return (
    <ol className="panel mb-2.5 px-2.25 py-1.5">
      {steps.map((s, i) => (
        <li key={i} className="flex min-h-10 items-center gap-3 text-sm text-[#b9b9bf] [&_b]:font-semibold [&_b]:text-foreground">
          <span className="grid size-6 shrink-0 place-items-center rounded-[7px] bg-gold/12 text-[12.5px] font-semibold text-gold">{i + 1}</span>
          <span>{s}</span>
        </li>
      ))}
    </ol>
  );
}

/** The first thing you see, and the guide in Settings. */
export function Welcome({ onClose }: { onClose?: () => void }) {
  const { state, layout } = useApp();
  const { scanKey, overlayKey } = state.settings;
  const key = <Kbd>{scanKey}</Kbd>;
  const start = () => invoke("setup", { on: true });
  const small = "px-2.25 text-[13px] text-muted-foreground";
  return (
    <Shell
      status={<span className="flex flex-wrap items-center gap-1.75">Scan {key}<span className="ml-1.5">Overlay</span> <Kbd>{overlayKey}</Kbd></span>}
      hint={!onClose && <button className="rounded px-1 underline underline-offset-3 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/80" onClick={start}>Change keys</button>}
      actions={onClose ? <Button size="sm" onClick={onClose}>Close guide</Button> : <Button size="sm" onClick={start}>Set up</Button>}
    >
      <Hero title="See what you earn while you play">
        <p className="mt-2 max-w-100 text-sm leading-relaxed text-gold-soft">Scan your stash before you play and again after. You get your profit in Divine, and per hour.</p>
      </Hero>
      <h2 className={cn(small, "mt-4 mb-2 font-medium")}>Works with these special stash tabs</h2>
      <div className="grid grid-cols-3 gap-1.75">
        {layout.map((t) => <div key={t.id} className="panel flex h-12 items-center gap-2.5 px-1.75 text-[13.5px] font-medium max-[439px]:text-[12.5px]"><Tile code={faceOf(t.id)} />{t.label}</div>)}
      </div>
      <p className={cn(small, "mt-2.5")}>Normal tabs, gear and maps can't be read.</p>
      <h2 className={cn(small, "mt-4 mb-2 font-medium")}>How it works</h2>
      <NumberedSteps steps={[<><b>Check it once.</b> The app shows what it read, you confirm.</>, <><b>Before you play,</b> press {key} on each tab.</>, <><b>After you play,</b> press {key} on them again.</>]} />
      <div className="flex gap-3 rounded-xl px-3.5 py-3 text-[13px] leading-relaxed text-[#b9b9bf] shadow-[inset_0_0_0_1px_rgb(255_255_255/0.08)]">
        <ShieldCheck className="mt-0.5 size-4.5 shrink-0 text-gain" />
        <p>It takes one picture of your screen when you press {scanKey}, reads the numbers and throws the picture away. Pictures never leave your computer.</p>
      </div>
    </Shell>
  );
}

type Slot = { x: number; y: number; size: number; text: string; check: boolean };
type Found = { box: number[]; tab: string | null; slots: Slot[] };
type Shot = { w: number; h: number; image: string; found: Found | null };
type Box = { x: number; y: number; w: number; h: number };

/** Finding the stash on the screen, and checking that it reads right. */
export function Setup() {
  const { state } = useApp();
  const [shot, setShot] = useState<Shot | null>();
  const [found, setFound] = useState<Found | null>(null);
  const [error, setError] = useState<string>();
  const [whole, setWhole] = useState(false);

  useEffect(() => {
    const load = () => invoke<Shot | null>("get_shot").then((s) => { setShot(s); setFound(s?.found ?? null); setError(undefined); setWhole(false); });
    load();
    const off = listen("shot", load);
    return () => void off.then((f) => f());
  }, []);

  const key = <Kbd>{state.settings.scanKey}</Kbd>;
  const again = () => { invoke("setup", { on: true }); setShot(null); setFound(null); };
  const leave = <Button variant="secondary" size="sm" onClick={() => invoke("setup", { on: false })}>{state.ready ? "Cancel" : "Back"}</Button>;

  if (!shot)
    return (
      <Shell lead={leave}>
        <Title title="Show it your stash">The app needs one picture to learn where your stash is on the screen.</Title>
        <NumberedSteps steps={[<>Set the game to <b>Windowed Fullscreen</b>.</>, "Open your stash on one of the six special tabs.", <>Move the mouse off the stash and press {key}.</>]} />
        <section className="panel mb-2.5 grid justify-items-center px-5 pt-7.5 pb-7 text-center">
          <span className="goldkey mb-4 grid h-13.5 min-w-15.5 place-items-center rounded-xl px-4 text-xl font-semibold">{state.settings.scanKey}</span>
          <p className="text-sm font-semibold">Waiting for your picture</p>
          <p className="mt-0.5 text-[13px] text-muted-foreground">It shows up here when you press the key in the game.</p>
        </section>
        <Section title="Nothing happens? Choose other keys">
          <Keys />
          <p className="px-2.25 pt-1 pb-2.5 text-[13px] text-muted-foreground">On some laptops you hold Fn for F keys.</p>
        </Section>
      </Shell>
    );

  const unsure = found?.slots.filter((s) => s.check).length ?? 0;
  const reads = !!found?.tab && !whole;
  return (
    <Shell
      lead={state.ready ? leave : <Button variant="secondary" size="sm" onClick={again}>Take a new picture</Button>}
      hint={state.ready && <Button variant="secondary" size="sm" onClick={again}>Take a new picture</Button>}
      actions={found?.tab && <Button size="sm" onClick={() => invoke("finish_setup").catch((m) => setError(String(m)))}>Looks right</Button>}
    >
      {reads ? (
        <Title title="Does this match your stash?">Found your <b className="font-semibold text-foreground">{found.tab}</b> tab. The picture shows the game's number, and below it is what the app read.</Title>
      ) : found && !found.tab ? (
        <Title title="That tab can't be read">Your stash was found, but this isn't one of the six special tabs. Open one of them and press {key} again.</Title>
      ) : (
        <Title title={found ? "Draw a box around your stash" : "The stash wasn't found"}>Drag a box around the whole stash window, from the title down. Or press {key} again with the stash open.</Title>
      )}
      {reads ? <Numbers image={shot.image} slots={found.slots} /> : <Picture shot={shot} found={found} onDraw={(b) => invoke<Found>("draw_box", b).then((f) => { setFound(f); setWhole(false); setError(undefined); }, (m) => { setFound(null); setError(String(m)); })} />}
      {error && <p className="mt-2.5 px-2.25 text-[13px] text-warn">{error}</p>}
      {reads && unsure > 0 && (
        <div className="mt-2.5 flex gap-3 rounded-xl px-3.5 py-3 text-[13px] leading-relaxed text-[#b9b9bf] shadow-[inset_0_0_0_1px_rgb(255_255_255/0.08)]">
          <TriangleAlert className="mt-0.5 size-4.5 shrink-0 text-warn" />
          <p><b className="font-semibold text-foreground">{unsure === 1 ? "1 number is uncertain." : `${unsure} numbers are uncertain.`}</b> That's fine, you can correct {unsure === 1 ? "it" : "them"} later in the list.</p>
        </div>
      )}
      {reads && <button className="mt-2 rounded px-2.25 py-1 text-[13px] text-muted-foreground underline underline-offset-3 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/80" onClick={() => setWhole(true)}>Numbers all wrong? Draw a box around the stash yourself</button>}
    </Shell>
  );
}

const Title = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <div className="px-2.25 pt-2.5 pb-4">
    <h1 className="text-[25px] leading-[1.16] font-semibold tracking-[-0.03em]">{title}</h1>
    <p className="mt-1.75 text-sm leading-relaxed text-[#b9b9bf]">{children}</p>
  </div>
);

/** Every item cut out of the picture, with what the app read below it. */
function Numbers({ image, slots }: { image: string; slots: Slot[] }) {
  const [pic, setPic] = useState<HTMLImageElement>();
  useEffect(() => {
    const i = new Image();
    i.onload = () => setPic(i);
    i.src = image;
  }, [image]);
  return (
    <div className="panel grid grid-cols-[repeat(auto-fill,minmax(50px,1fr))] gap-x-1 gap-y-1.75 px-2 py-3">
      {slots.map((s, i) => (
        <div key={i} className="grid justify-items-center gap-0.75">
          <Cut pic={pic} s={s} />
          <span className={cn("text-[13px] font-semibold", s.check ? "text-warn" : "text-gain")}>{s.text || "?"}</span>
        </div>
      ))}
    </div>
  );
}

function Cut({ pic, s }: { pic?: HTMLImageElement; s: Slot }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current?.getContext("2d");
    if (!pic || !c) return;
    c.imageSmoothingQuality = "high";
    c.drawImage(pic, s.x, s.y, s.size, s.size, 0, 0, 96, 96);
  }, [pic, s]);
  return <canvas ref={ref} width={96} height={96} className={cn("size-12 rounded-[7px]", s.check ? "ring-2 ring-warn" : "ring-1 ring-white/12")} />;
}

/** The whole picture, to draw a box on. */
function Picture({ shot, found, onDraw }: { shot: Shot; found: Found | null; onDraw: (b: Box) => void }) {
  const [drag, setDrag] = useState<Box>();
  const from = useRef<[number, number]>(null);
  const pic = useRef<HTMLDivElement>(null);
  const at = (e: React.PointerEvent): [number, number] => {
    const r = pic.current!.getBoundingClientRect();
    const k = shot.w / r.width;
    return [Math.min(Math.max(e.clientX - r.left, 0), r.width) * k, Math.min(Math.max(e.clientY - r.top, 0), r.height) * k];
  };
  const move = (e: React.PointerEvent) => {
    if (!from.current) return;
    const [x, y] = at(e);
    const [a, b] = from.current;
    setDrag({ x: Math.min(a, x), y: Math.min(b, y), w: Math.abs(x - a), h: Math.abs(y - b) });
  };
  const up = () => {
    from.current = null;
    setDrag(undefined);
    if (drag && drag.w >= 40 && drag.h >= 40) onDraw(drag);
  };
  const pct = (b: Box) => ({ left: `${(b.x / shot.w) * 100}%`, top: `${(b.y / shot.h) * 100}%`, width: `${(b.w / shot.w) * 100}%`, height: `${(b.h / shot.h) * 100}%` });
  return (
    <div
      ref={pic}
      className="relative cursor-crosshair touch-none overflow-hidden rounded-xl ring-1 ring-white/12"
      onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); from.current = at(e); }}
      onPointerMove={move}
      onPointerUp={up}
    >
      <img src={shot.image} alt="Picture of your screen" draggable={false} className="block w-full" />
      {drag ? <div className="absolute rounded-sm border-2 border-gold bg-gold/10" style={pct(drag)} />
        : found && <div className="absolute rounded-sm border-2 border-gain" style={pct({ x: found.box[0], y: found.box[1], w: found.box[2], h: found.box[3] })} />}
    </div>
  );
}
