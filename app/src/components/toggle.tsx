import { cn } from "@/lib/utils";

/** One of a few choices, side by side. */
export function Choice<T extends string | boolean>({ label, value, options, onChange }: { label: string; value: T; options: readonly (readonly [T, React.ReactNode])[]; onChange: (v: T) => void }) {
  return (
    <span className="flex shrink-0 rounded-lg bg-background p-0.5 shadow-[inset_0_0_0_1px_rgb(255_255_255/0.09)]" role="group" aria-label={label}>
      {options.map(([v, text]) => (
        <button key={String(v)} type="button" aria-pressed={value === v} className={cn("h-6.5 rounded-md px-3 text-[13px] font-medium whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-ring/80", value === v ? "bg-[#303033] text-foreground" : "text-muted-foreground hover:text-foreground")} onClick={() => onChange(v)}>{text}</button>
      ))}
    </span>
  );
}

const ON_OFF = [[true, "On"], [false, "Off"]] as const;

/** On or off, in words. */
export function Toggle({ label, on, onChange }: { label: string; on: boolean; onChange: (on: boolean) => void }) {
  return <Choice label={label} value={on} options={ON_OFF} onChange={onChange} />;
}
