import { useEffect, useRef, useState } from "react";
import { ItemIcon } from "@/components/amount";
import { Term, type TipText } from "@/components/tip";
import type { Summary } from "@/lib/data";
import { cn } from "@/lib/utils";

/** Runs from the old total to the new one after a scan. Another session (`id`) just shows its own. */
export function useCountUp(target: number, id: number) {
  const [shown, setShown] = useState(target);
  const last = useRef({ id, value: target });
  useEffect(() => {
    const from = last.current.value;
    const jump = last.current.id !== id || from === target || document.hidden || matchMedia("(prefers-reduced-motion: reduce)").matches;
    last.current = { id, value: target };
    if (jump) return setShown(target);
    const began = performance.now();
    let frame = requestAnimationFrame(function step(now) {
      const t = Math.min(Math.max(now - began, 0) / 700, 1);
      setShown(t === 1 ? target : from + (target - from) * (1 - (1 - t) ** 3));
      if (t < 1) frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [target, id]);
  return shown;
}

/** The gold panel: the one bright thing on a page. */
export function Hero({ label, big, title, icon = "CurrencyModValues", children }: { icon?: string; label?: React.ReactNode; big?: string; title?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <section className="hero mb-2.5 overflow-hidden rounded-[14px] px-5 pt-4.5 pb-4">
      <div className="flex min-h-23 items-center justify-between gap-4">
        <div className="min-w-0">
          {label && <p className="mb-1.5 text-sm font-medium text-gold-soft">{label}</p>}
          {big && <p className="big text-[60px] leading-[0.95] font-semibold tracking-[-0.045em] whitespace-nowrap text-gold-bright">{big.replace("-", "−")}</p>}
          {title && <h1 className="max-w-76 text-[25px] leading-[1.16] font-semibold tracking-[-0.03em] text-gold-bright">{title}</h1>}
        </div>
        <ItemIcon code={icon} className="mr-1 size-23 drop-shadow-[0_10px_12px_rgb(26_15_4/0.69)]" />
      </div>
      {children}
    </section>
  );
}

export type Stat = { value: string; label: string; tip?: TipText };
export function Stats({ stats }: { stats: Stat[] }) {
  return (
    <dl className="mt-3.5 flex flex-wrap justify-between gap-x-3 gap-y-2 text-[13px] text-[#d3bf9b]">
      {stats.map((s) => (
        <div key={s.label} className="flex flex-col-reverse">
          <dt>{s.tip ? <Term {...s.tip}>{s.label}</Term> : s.label}</dt>
          <dd className="text-base leading-tight font-semibold tracking-[-0.01em] text-gold-bright">{s.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** How much of what you gained is left after what you spent. */
export function Kept({ s, className }: { s: Summary; className?: string }) {
  const part = s.gained > 0 ? Math.max(s.total / s.gained, 0) : 0;
  return (
    <div aria-hidden="true" className={cn("h-1.5 overflow-hidden rounded-full bg-black/35", className)}>
      <div className="meter h-full rounded-full transition-[width] duration-700" style={{ width: `${part * 100}%` }} />
    </div>
  );
}

/** One piece per tab, filled when it's scanned. */
export function Steps({ done, of }: { done: number; of: number }) {
  return <div aria-hidden="true" className="mt-3.5 flex gap-1">{Array.from({ length: of }, (_, i) => <span key={i} className={cn("h-1.5 flex-1 rounded-full", i < done ? "meter" : "bg-black/35")} />)}</div>;
}
