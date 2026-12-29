import { Check } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { Count } from "@/lib/data";

let closeOpen: (() => void) | undefined;

/** Like useState for "what is being edited", but opening one row closes the row that was open. */
export function useEditing<T>() {
  const [edit, setEdit] = useState<T>();
  const close = useRef(() => setEdit(undefined)).current;
  const set = useCallback((v?: T) => {
    if (closeOpen !== close) closeOpen?.();
    closeOpen = v === undefined ? undefined : close;
    setEdit(v);
  }, [close]);
  useEffect(() => () => { if (closeOpen === close) closeOpen = undefined; }, [close]);
  return [edit, set] as const;
}

type Field = { id: string; label: string; n: number | null };

/** Number fields on the right of a row, where its price was. Enter saves, Escape cancels. */
export function CountEditor({ name, fields, focus, save, onSave, onCancel }: { name: string; fields: Field[]; focus?: string; save?: string; onSave: (id: string, n: number) => void; onCancel: () => void }) {
  const [text, setText] = useState(() => Object.fromEntries(fields.map((f) => [f.id, f.n === null ? "" : String(f.n)])));
  const ready = fields.some((f) => text[f.id] !== "");
  return (
    <form
      className="relative flex shrink-0 items-center gap-1.5"
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => { if (e.key === "Escape") onCancel(); }}
      onSubmit={(e) => {
        e.preventDefault();
        for (const f of fields) if (text[f.id] !== "") onSave(f.id, Number(text[f.id]));
        onCancel();
      }}
    >
      {fields.map((f, i) => (
        <span key={f.id} className="flex items-center gap-1.5">
          {i > 0 && <span aria-hidden="true" className="text-xs text-muted-foreground">→</span>}
          <Input
            autoFocus={f.id === (focus ?? fields[0].id)}
            inputMode="numeric"
            aria-label={`${name}, ${f.label}`}
            className="h-7 rounded-[7px] border-0 px-1 text-center text-sm font-semibold shadow-[inset_0_0_0_1px_rgb(255_255_255/0.15)] selection:bg-gold/30 selection:text-foreground focus-visible:ring-[1.5px] focus-visible:ring-gold md:text-sm dark:bg-background"
            style={{ width: Math.max(46, 18 + text[f.id].length * 9) }}
            value={text[f.id]}
            onFocus={(e) => e.target.select()}
            onChange={(e) => { const v = e.target.value.replace(/\D/g, "").slice(0, 7); setText((t) => ({ ...t, [f.id]: v })); }}
          />
        </span>
      ))}
      <Button type="button" variant="secondary" size="xs" onClick={onCancel}>Cancel</Button>
      <Button type="submit" size="xs" disabled={!ready}>{save ?? "Save"}</Button>
    </form>
  );
}

/** What to ask about a number the app isn't sure of. */
export function question(c: Count, start?: boolean) {
  const n = c.n?.toLocaleString("en-US");
  if (n === undefined) return start ? "Couldn't read the start number" : "Couldn't read this number";
  return start ? `Was it ${n} at the start?` : c.read !== undefined ? `Is it still ${n}?` : `Is ${n} right?`;
}

/** The answers to that question: yes, or change it. */
export function CheckCount({ c, name, onYes, onEdit }: { c: Count; name: string; onYes: (n: number) => void; onEdit: () => void }) {
  const n = c.n;
  return (
    <div className="relative flex shrink-0 items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
      {n !== null && (
        <Button size="xs" className="bg-none bg-gain/14 text-gain shadow-none hover:bg-gain/22" aria-label={`Yes, ${n.toLocaleString("en-US")} ${name} is right`} onClick={() => onYes(n)}><Check className="size-3.5" /> Yes</Button>
      )}
      <Button size="xs" variant="secondary" aria-label={`Edit ${name}`} onClick={onEdit}>{n === null ? "Enter number" : "Edit"}</Button>
    </div>
  );
}
