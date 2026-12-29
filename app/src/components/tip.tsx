import { Tooltip } from "radix-ui";
import { cn } from "@/lib/utils";

export type TipText = { title: string; text: React.ReactNode };
type TipProps = TipText & { children: React.ReactNode; align?: "start" | "center" | "end" };

/** A short explanation when you point at something. */
export function Tip({ title, text, children, align = "center" }: TipProps) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content side="bottom" align={align} sideOffset={6} collisionPadding={12} className="tip z-50 w-max max-w-62 animate-in rounded-[10px] px-3 pt-2 pb-2.5 text-[12.5px] leading-normal text-[#b9b9bf] duration-100 fade-in-0">
          <p className="text-[13px] font-semibold text-foreground">{title}</p>
          <p className="text-pretty">{text}</p>
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

/** A word with a dotted line under it, which shows there's more to know. The keyboard can reach it too. */
export function Term({ children, className, ...tip }: TipText & { children: React.ReactNode; className?: string }) {
  return (
    <Tip {...tip}>
      <span tabIndex={0} className={cn("cursor-default rounded-[3px] underline decoration-gold/55 decoration-dotted decoration-1 underline-offset-[3.5px] outline-none focus-visible:ring-2 focus-visible:ring-ring/80", className)}>{children}</span>
    </Tip>
  );
}

export const Tips = ({ children }: { children: React.ReactNode }) => <Tooltip.Provider delayDuration={250} disableHoverableContent>{children}</Tooltip.Provider>;
