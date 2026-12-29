import { amount, iconOf, type Summary } from "@/lib/data";
import { cn } from "@/lib/utils";

export function ItemIcon({ code, className }: { code: string; className?: string }) {
  return <img src={iconOf(code)} alt="" draggable={false} className={cn("shrink-0 object-contain", className)} />;
}

/** An item on its own small tile, as in every list. */
export function Tile({ code, className }: { code: string; className?: string }) {
  return <span className={cn("tile grid size-8.5 shrink-0 place-items-center", className)}><ItemIcon code={code} className="size-6.5" /></span>;
}

/** A value and its unit. Exalted amounts are dimmer, so a big number of them never looks like a lot of Divine. */
export function Amount({ v, exalted, about, tone, className }: { v: number; exalted: number | null; about?: boolean; tone?: "gold" | "quiet"; className?: string }) {
  const a = amount(v, exalted);
  const divine = a.unit === "divine";
  return (
    <span className={cn("whitespace-nowrap", className)}>
      <span className={divine && tone !== "quiet" ? cn("font-semibold", tone === "gold" && v > 0 ? "text-gold" : "text-foreground") : "font-normal text-muted-foreground"}>
        {about && "~"}{a.text.replace("-", "−")}
      </span>
      <span className="ml-1 inline-block w-5.25 text-left text-xs font-normal text-muted-foreground">{divine ? "div" : "ex"}</span>
    </span>
  );
}

/** One line each for the tabs that have nothing to list. */
export function TabLines({ s, running, className }: { s: Summary; running: boolean; className?: string }) {
  const lines = [
    ["No change", s.unchanged],
    [running ? "Not scanned again yet" : "Start saved", s.startOnly],
    ["Not scanned", s.unscanned],
  ] as const;
  const show = lines.filter((l) => l[1].length);
  if (!show.length) return null;
  return (
    <div className={cn("space-y-1", className)}>
      {show.map(([label, tabs]) => (
        <p key={label}><span className="text-muted-foreground">{label}: </span>{tabs.join(", ")}</p>
      ))}
    </div>
  );
}
