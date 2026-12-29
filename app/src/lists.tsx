import { invoke } from "@tauri-apps/api/core";
import { ChevronRight, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { Amount, Tile } from "@/components/amount";
import { CheckCount, CountEditor, question, useEditing } from "@/components/count-editor";
import { Button } from "@/components/ui/button";
import type { Count, Fresh, Group, Row, Summary } from "@/lib/data";
import { cn } from "@/lib/utils";

const WIDE = "(min-width: 860px)";
function useWide() {
  const [wide, setWide] = useState(() => matchMedia(WIDE).matches);
  useEffect(() => {
    const m = matchMedia(WIDE);
    const on = () => setWide(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return wide;
}

type ListProps = { exalted: number | null; fresh?: Fresh; locked?: boolean };
const asks = (r: Row) => r.check && !r.excluded;

/** Numbers the app isn't sure of, from all tabs, above everything else. */
export function Checks({ s, fresh }: { s: Summary; fresh: Fresh }) {
  if (!s.checks) return null;
  return (
    <section className="panel panel-warn mb-2.5 p-1.25" aria-label="Numbers to check">
      <h2 className="flex h-8.5 items-center gap-1.75 px-2.25 text-[13px] font-medium text-warn"><TriangleAlert className="size-3.75" /> {s.checks === 1 ? "1 number to check" : `${s.checks} numbers to check`}</h2>
      {s.groups.map((g) => g.rows.filter(asks).map((r) => <ItemRow key={g.id + r.code} r={r} exalted={s.exalted} fresh={fresh.codes.has(r.code) ? fresh.turn : 0} single={g.scans === 1} />))}
    </section>
  );
}

/** One list, or two columns of about the same height in a wide window. */
export function Groups({ groups: all, ...rest }: ListProps & { groups: Group[] }) {
  // rows with a question are listed under "numbers to check"
  const groups = rest.locked ? all : all.map((g) => ({ ...g, rows: g.rows.filter((r) => !asks(r)) })).filter((g) => g.rows.length);
  const two = useWide() && !rest.locked && groups.length > 1;
  const cols: { height: number; groups: Group[] }[] = [{ height: 0, groups: [] }, { height: 0, groups: [] }];
  for (const g of groups) {
    const col = two && cols[1].height < cols[0].height ? cols[1] : cols[0];
    col.groups.push(g);
    col.height += 1 + Math.min(g.rows.length, SHOWN + 2);
  }
  return (
    <div className={cn("grid items-start gap-2.5", two && "grid-cols-2")}>
      {cols.map((c, i) => c.groups.length > 0 && <div key={i} className={cn("grid min-w-0", rest.locked ? "gap-1" : "gap-2.5")}>{c.groups.map((g) => <GroupCard key={g.id} g={g} {...rest} />)}</div>)}
    </div>
  );
}

/** Lists longer than this fold their cheapest items into one line. */
const SHOWN = 5;

function GroupCard({ g, exalted, fresh, locked }: ListProps & { g: Group }) {
  // never fold away an item left out or a missing price
  const plain = (r: Row) => !r.excluded && r.value !== null;
  const spent = g.rows.filter((r) => plain(r) && r.value! < 0).reverse();
  const gains = g.rows.filter((r) => !spent.includes(r));
  const cheap = gains.filter((r, i) => i >= SHOWN && plain(r) && r.value! < 0.1);
  const small = cheap.length > 1 ? cheap : [];
  const row = (r: Row) => <ItemRow key={r.code} r={r} exalted={exalted} fresh={fresh?.codes.has(r.code) ? fresh.turn : 0} single={g.scans === 1} locked={locked} />;
  const fold = (rows: Row[], label: string) => rows.length > 0 && (
    <Fold rows={rows} label={label} exalted={exalted} fresh={fresh && rows.some((r) => fresh.codes.has(r.code)) ? fresh.turn : 0}>{rows.map(row)}</Fold>
  );
  return (
    <section className={cn("min-w-0", !locked && "panel p-1.25")}>
      <h2 className={cn("flex h-8.5 items-center px-2.25 text-[13px] font-medium text-muted-foreground", locked && "px-1.5")}>
        <span className="flex-1">{g.label}</span>
        {g.scans > 1 && <Amount v={g.value} exalted={exalted} tone="gold" className="text-sm" />}
      </h2>
      {gains.filter((r) => !small.includes(r)).map(row)}
      {fold(small, `${small.length} smaller items`)}
      {fold(spent, spent.length === 1 ? "1 item spent" : `${spent.length} items spent`)}
    </section>
  );
}

/** Highlight behind a line the latest scan changed. A new `turn` plays it again. */
const Glow = ({ turn }: { turn: number }) => (turn ? <span key={turn} aria-hidden="true" className="fresh pointer-events-none absolute inset-0 rounded-lg" /> : null);

function Fold({ rows, label, exalted, fresh, children }: { rows: Row[]; label: string; exalted: number | null; fresh: number; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="relative flex h-8.5 w-full items-center gap-2.75 rounded-lg pr-2.25 pl-1.5 text-[13px] text-muted-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/80" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Glow turn={fresh} />
        <span className="grid w-8.5 place-items-center"><ChevronRight className={cn("size-3.5 opacity-75 transition-transform", open && "rotate-90")} /></span>
        <span className="flex-1 text-left">{label}</span>
        <Amount v={rows.reduce((t, r) => t + (r.value ?? 0), 0)} exalted={exalted} tone="quiet" />
      </button>
      {open && children}
    </>
  );
}

function ItemRow({ r, exalted, fresh, single, locked }: { r: Row; exalted: number | null; fresh: number; single: boolean; locked?: boolean }) {
  const [edit, setEdit] = useEditing<"start" | "now">();
  const save = (which: string, n: number) => {
    const c = which === "start" ? r.start : r.now;
    if (n !== c.n || c.check || c.rounded) invoke("correct", { tab: r.tab, code: r.code, which, n });
  };
  // one question at a time
  const ask = r.excluded || locked || edit ? undefined : r.now.check ? "now" : r.start.check && !single ? "start" : undefined;
  const num = (which: "start" | "now") => <Num c={r[which]} which={which} name={r.name} locked={locked || r.excluded} onEdit={() => setEdit(which)} />;
  const tools = !locked && !edit && !ask && !r.excluded;
  return (
    <div className={cn("group relative flex h-11 items-center gap-2.75 rounded-lg pr-2.25 pl-1.5 text-sm font-medium", !locked && "hover:bg-accent", edit && "bg-accent", r.excluded && "text-muted-foreground")}>
      <Glow turn={fresh} />
      <Tile code={r.code} className={cn(r.excluded && "opacity-40")} />
      <div className="relative min-w-0 flex-1 leading-tight">
        <div className="truncate">{r.name}</div>
        <div className="-ml-1 flex h-4.5 items-center text-xs font-normal text-muted-foreground">
          {ask ? <span className="truncate pl-1 text-warn">{question(r[ask], ask === "start")}</span>
            : edit ? <span className="pl-1">{single ? "How many?" : "Start → now"}</span>
            : r.excluded ? <span className="pl-1">Left out</span>
            : <>{!single && <>{num("start")}<span aria-hidden="true">→</span></>}{num("now")}</>}
        </div>
      </div>
      {edit ? (
        <CountEditor
          name={r.name}
          focus={edit}
          fields={single ? [{ id: "now", label: "How many", n: r.now.n }] : [{ id: "start", label: "At the start", n: r.start.n }, { id: "now", label: "Now", n: r.now.n }]}
          onSave={save}
          onCancel={() => setEdit(undefined)}
        />
      ) : ask ? (
        <CheckCount key={ask} c={r[ask]} name={r.name} onYes={(n) => save(ask, n)} onEdit={() => setEdit(ask)} />
      ) : (
        <>
          {tools && (
            // no width instead of hidden, so the keyboard can reach them
            <div className="relative -mr-2.75 flex w-0 gap-1.5 overflow-hidden opacity-0 group-focus-within:mr-0 group-focus-within:w-auto group-focus-within:overflow-visible group-focus-within:opacity-100 group-hover:mr-0 group-hover:w-auto group-hover:overflow-visible group-hover:opacity-100">
              <Button variant="secondary" size="xs" aria-label={`Edit ${r.name}`} onClick={() => setEdit("now")}>Edit</Button>
              <Button variant="secondary" size="xs" aria-label={`Leave out ${r.name}`} onClick={() => invoke("toggle", { code: r.code })}>Leave out</Button>
            </div>
          )}
          {r.excluded && !locked && <Button variant="secondary" size="xs" aria-label={`Count ${r.name}`} onClick={() => invoke("toggle", { code: r.code })}>Count it</Button>}
          {!!r.gain && (
            <span className={cn("relative rounded-md px-1.5 py-0.5 text-[13px]", tools && "group-focus-within:hidden group-hover:hidden", r.gain > 0 && !r.excluded ? "bg-gain/10 text-gain" : "bg-white/5 text-muted-foreground")}>
              {r.gain > 0 ? "+" : "−"}{Math.abs(r.gain).toLocaleString("en-US")}
            </span>
          )}
          <span className={cn("relative min-w-19.5 text-right", r.excluded && "opacity-50")} title={r.old ? "Few trades lately, so this is an older price" : undefined}>
            {r.gain === null || single ? null : r.value === null ? <span className="text-[13px] font-normal text-muted-foreground">No price</span> : <Amount v={r.value} exalted={exalted} about={r.old} />}
          </span>
        </>
      )}
    </div>
  );
}

/** A count you can click to correct. */
function Num({ c, which, name, locked, onEdit }: { c: Count; which: "start" | "now"; name: string; locked?: boolean; onEdit: () => void }) {
  const label = c.n === null ? "?" : `${c.rounded ? "≈" : ""}${c.n.toLocaleString("en-US")}`;
  if (locked) return <span className="px-1">{label}</span>;
  return (
    <button
      className={cn("rounded px-1 hover:bg-white/10 hover:text-foreground", c.check && "bg-warn/15 text-warn")}
      title={c.rounded ? "The game rounds this number. Click to type the exact one." : undefined}
      aria-label={`${name}, ${which} ${label}. Correct it`}
      onClick={onEdit}
    >
      {label}
    </button>
  );
}
