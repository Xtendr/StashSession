import { cn } from "@/lib/utils";

/** On or off, in words. */
export function Toggle({ label, on, onChange }: { label: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <span className="flex shrink-0 rounded-lg bg-background p-0.5 shadow-[inset_0_0_0_1px_rgb(255_255_255/0.09)]" role="group" aria-label={label}>
      {([[true, "On"], [false, "Off"]] as const).map(([v, text]) => (
        <button key={text} aria-pressed={on === v} className={cn("h-6.5 rounded-md px-3 text-[13px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring/80", on === v ? "bg-[#303033] text-foreground" : "text-muted-foreground hover:text-foreground")} onClick={() => onChange(v)}>{text}</button>
      ))}
    </span>
  );
}
