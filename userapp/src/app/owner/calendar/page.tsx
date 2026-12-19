"use client";
import { ArrowUpRight, CalendarDays, CalendarX2, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useI18n } from "@/components/i18n-provider";
import { StatusBadge } from "@/components/workspace/status-badge";
import { Thumb } from "@/components/workspace/thumb";
import { WorkspaceHead } from "@/components/workspace/workspace-heading";
import { Alert, Button, inputStyles, PageLoading, Pill } from "@/components/ui";
import { Sheet } from "@/components/ui/sheet";
import { api, ApiRequestError } from "@/lib/api";
import { fmt, useOrg } from "@/lib/owner";
import { pkClock, when } from "@/lib/tasks";
import type { MessageKey } from "@/i18n/messages";

type View = "day" | "week" | "month";
type State = "HELD" | "RESERVED" | "OUT" | "RETURNED" | "MAINTENANCE" | "BLOCKED";
type Unit = { id: string; assetTag: string; status: string; listing: { id: string; slug: string; titleEn: string; branchId: string; cover: string | null } };
type Alloc = {
  id: string; unitId: string; state: State; occupiedFrom: string; occupiedUntil: string; reason: string | null;
  booking: { id: string; reference: string; status: string; startAt: string; endAt: string; renter: string } | null;
};
type CalendarData = { units: Unit[]; allocations: Alloc[] };

// Branches are in Pakistan: UTC+5 all year. Dates in this page are PKT calendar dates.
const PK = 5 * 3_600_000;
const DAY = 86_400_000;
const pkMidnight = (date: string) => new Date(Date.parse(`${date}T00:00:00Z`) - PK);
const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const todayPk = () => new Date(Date.now() + PK).toISOString().slice(0, 10);
const localInputToUtc = (v: string) => new Date(Date.parse(`${v}:00Z`) - PK);

const STATE_STYLE: Record<State, string> = {
  HELD: "border border-pending bg-pending-bg text-pending",
  RESERVED: "bg-primary text-primary-fg",
  OUT: "bg-info text-surface",
  RETURNED: "bg-info-bg text-info",
  MAINTENANCE: "border border-danger bg-danger-bg text-danger [background-image:repeating-linear-gradient(45deg,transparent_0_6px,rgba(220,38,38,.12)_6px_12px)]",
  BLOCKED: "bg-line text-ink",
};

function rangeOf(view: View, anchor: string) {
  if (view === "day") return { start: anchor, days: 1 };
  if (view === "week") {
    const dow = new Date(`${anchor}T00:00:00Z`).getUTCDay();
    return { start: addDays(anchor, -((dow + 6) % 7)), days: 7 }; // weeks start on Monday
  }
  const first = `${anchor.slice(0, 7)}-01`;
  const [y, m] = first.split("-").map(Number);
  return { start: first, days: new Date(Date.UTC(y!, m!, 0)).getUTCDate() };
}

/** Where each entry sits in the grid. Days are filled whole, so even a two-hour rental is readable; clashes go on a second line. */
function place(list: Alloc[], from: number, days: number, byHour: boolean) {
  const span = days * DAY;
  const lanes: number[] = [];
  return list.map((a) => {
    let s = Math.max(0, Date.parse(a.occupiedFrom) - from);
    let e = Math.min(span, Date.parse(a.occupiedUntil) - from);
    if (!byHour) { s = Math.floor(s / DAY) * DAY; e = Math.ceil(e / DAY) * DAY; }
    else e = Math.max(e, s + DAY / 12);
    let lane = lanes.findIndex((end) => end <= s);
    if (lane < 0) lane = lanes.push(0) - 1;
    lanes[lane] = e;
    return { a, lane, start: (s / span) * 100, width: (Math.min(e, span) - s) / span * 100 };
  });
}

export default function CalendarPage() {
  return <Suspense><Calendar /></Suspense>;
}

function Calendar() {
  const { t } = useI18n();
  const { org, isPending } = useOrg();
  const qc = useQueryClient();
  const wantsBlock = useSearchParams().get("block") === "1";
  const [view, setView] = useState<View>("week");
  const [anchor, setAnchor] = useState(todayPk);
  const [branchId, setBranchId] = useState("");
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const [block, setBlock] = useState<{ day: string; unitId?: string } | null>(() => (wantsBlock ? { day: todayPk() } : null));
  const [picked, setPicked] = useState<Alloc | null>(null);

  const { start, days } = rangeOf(view, anchor);
  const from = pkMidnight(start);
  const to = new Date(from.getTime() + days * DAY);
  const cal = useQuery({
    queryKey: ["calendar", org?.id, branchId, from.toISOString(), to.toISOString()],
    enabled: !!org,
    queryFn: () => api<CalendarData>(`/owner/calendar?${new URLSearchParams({ organizationId: org!.id, from: from.toISOString(), to: to.toISOString(), ...(branchId ? { branchId } : {}) })}`),
  });
  const unblock = useMutation({
    mutationFn: (id: string) => api(`/owner/blocks/${id}`, { method: "DELETE" }),
    onSuccess: () => { setPicked(null); qc.invalidateQueries({ queryKey: ["calendar"] }); },
  });

  const day = view === "day";
  const cols = day ? 24 : days;
  const today = todayPk();
  const dateOf = (i: number) => addDays(start, i);
  const format = (o: Intl.DateTimeFormatOptions, d: string) => new Intl.DateTimeFormat("en-PK", { timeZone: "UTC", ...o }).format(new Date(`${d}T00:00:00Z`));
  const title = view === "month" ? format({ month: "long", year: "numeric" }, start) : day ? format({ weekday: "long", day: "numeric", month: "long" }, start)
    : `${format({ day: "numeric", month: "short" }, start)} – ${format({ day: "numeric", month: "short", year: "numeric" }, dateOf(6))}`;
  const move = (dir: -1 | 1) => {
    if (view !== "month") return setAnchor(addDays(anchor, dir * days));
    const [y, m] = anchor.split("-").map(Number);
    setAnchor(new Date(Date.UTC(y!, m! - 1 + dir, 1)).toISOString().slice(0, 10));
  };

  if (isPending) return <PageLoading label={t("common.loading")} />;
  if (!org) return null;
  const units = cal.data?.units ?? [];
  const allocations = cal.data?.allocations ?? [];
  const of = (unitId: string) => allocations.filter((a) => a.unitId === unitId);
  const items = [...new Map(units.map((u) => [u.listing.id, u.listing])).values()].map((listing) => ({ listing, units: units.filter((u) => u.listing.id === listing.id) }));
  const unitOf = (id: string) => units.find((u) => u.id === id);
  const text = (a: Alloc) => a.booking?.renter ?? a.reason ?? t(`cal.state.${a.state}` as MessageKey);
  const describe = (a: Alloc) => `${unitOf(a.unitId)?.listing.titleEn} · ${unitOf(a.unitId)?.assetTag}: ${t(`cal.state.${a.state}` as MessageKey)}, ${text(a)}, ${when(a.occupiedFrom, t)} – ${when(a.occupiedUntil, t)}`;
  // Free = usable and untouched for the whole day.
  const freeOn = (list: Unit[], i: number) => {
    const s = from.getTime() + i * DAY;
    return list.filter((u) => u.status === "READY" && !of(u.id).some((a) => Date.parse(a.occupiedFrom) < s + DAY && Date.parse(a.occupiedUntil) > s)).length;
  };
  const columns = { gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` };
  const isNow = (i: number) => (day ? start === today && i === new Date(Date.now() + PK).getUTCHours() : dateOf(i) === today);
  const agenda = allocations.map((a) => ({ a, day: new Date(Math.max(Date.parse(a.occupiedFrom), from.getTime()) + PK).toISOString().slice(0, 10) }));

  return (
    <div className="rs-page">
      <WorkspaceHead title={t("cal.title")}>
        {org.branches.length > 1 && (
          <select aria-label={t("inv.branch")} value={branchId} onChange={(e) => setBranchId(e.target.value)} className="rs-select">
            <option value="">{t("cal.allBranches")}</option>
            {org.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        )}
        <Button onClick={() => setBlock({ day: anchor })}><CalendarX2 size={17} aria-hidden />{t("cal.block")}</Button>
      </WorkspaceHead>

      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1">
          <Button variant="ghost" onClick={() => setAnchor(today)}>{t("cal.today")}</Button>
          <Button variant="subtle" size="icon" onClick={() => move(-1)} aria-label={t("cal.prev")}><ChevronLeft size={20} className="rtl:-scale-x-100" aria-hidden /></Button>
          <Button variant="subtle" size="icon" onClick={() => move(1)} aria-label={t("cal.next")}><ChevronRight size={20} className="rtl:-scale-x-100" aria-hidden /></Button>
          <h2 className="ms-1 text-lg font-bold sm:text-xl" aria-live="polite">{title}</h2>
        </div>
        <div role="group" aria-label={t("cal.view")} className="rs-tabs">
          {(["day", "week", "month"] as View[]).map((v) => <button key={v} type="button" onClick={() => setView(v)} aria-pressed={view === v}>{t(`cal.${v}` as MessageKey)}</button>)}
        </div>
      </div>

      {cal.isError && <Alert tone="error">{cal.error.message} <Button variant="ghost" onClick={() => cal.refetch()}>{t("common.retry")}</Button></Alert>}
      {cal.isPending && <PageLoading label={t("common.loading")} />}
      {cal.data && units.length === 0 && <div className="rs-quiet"><CalendarDays size={26} strokeWidth={1.7} aria-hidden /><p>{t("cal.empty")}</p></div>}

      {units.length > 0 && (
        <div className="rs-cal hidden md:block">
          <div className="overflow-x-auto">
            <div style={{ minWidth: view === "month" ? 1100 : 760 }}>
              <div className="rs-cal-row rs-cal-head">
                <div className="rs-cal-name gap-2 text-sm font-semibold">{t("cal.items")}<span className="rounded-full bg-accent px-2 py-0.5 text-xs text-primary">{items.length}</span></div>
                <div className="grid" style={columns}>
                  {Array.from({ length: cols }, (_, i) => (
                    <button key={i} type="button" disabled={day} onClick={() => { setView("day"); setAnchor(dateOf(i)); }} data-now={isNow(i) || undefined} className="rs-cal-date">
                      {day ? <span className="text-xs">{i % 3 === 0 ? format({ hour: "numeric" }, start).replace(/\d+/, String(i % 12 || 12)).replace(/[ap]m/i, i < 12 ? "am" : "pm") : ""}</span>
                        : <><span className="text-xs">{format({ weekday: view === "week" ? "short" : "narrow" }, dateOf(i))}</span><strong>{format({ day: "numeric" }, dateOf(i))}</strong></>}
                    </button>
                  ))}
                </div>
              </div>
              {items.map(({ listing, units: list }) => {
                // Units with something planned always show; the rest open on click, so idle stock doesn't fill the page.
                const open = !!toggled[listing.id];
                return (
                  <div key={listing.id} className="rs-cal-item">
                    <div className="rs-cal-row">
                      <button type="button" aria-expanded={open} title={t("cal.allUnits")} onClick={() => setToggled({ ...toggled, [listing.id]: !open })} className="rs-cal-name flex items-center gap-3 text-start hover:bg-canvas">
                        <Thumb photos={[listing.cover ? { path: listing.cover, slug: listing.slug } : null]} className="size-12 shrink-0 rounded-xl" />
                        <span className="min-w-0 flex-1"><span className="line-clamp-2 text-sm leading-tight font-semibold">{listing.titleEn}</span>
                          <span className="mt-1 block text-xs text-muted">{t("cal.units")} · {list.length}</span>
                        </span>
                        <ChevronDown size={16} className={`shrink-0 text-muted transition-transform ${open ? "rotate-180" : ""}`} aria-hidden />
                      </button>
                      <div className="grid" style={columns}>
                        {Array.from({ length: cols }, (_, i) => {
                          const n = day ? 0 : freeOn(list, i);
                          return <div key={i} data-now={isNow(i) || undefined} className={`rs-cal-cell grid place-items-center text-xs tabular-nums ${!day && n === 0 ? "font-bold text-danger" : "text-muted"}`}>
                            {!day && (view === "week" ? (
                              <span className="rs-cal-availability" data-free={n > 0 || undefined}>
                                {n ? fmt(t("cal.free"), { n, of: list.length }) : t("cal.full")}
                              </span>
                            ) : n)}
                          </div>;
                        })}
                      </div>
                    </div>
                    {list.filter((u) => open || of(u.id).length > 0).map((u) => {
                      const bars = place(of(u.id), from.getTime(), days, day);
                      const lanes = Math.max(1, ...bars.map((b) => b.lane + 1));
                      return (
                        <div key={u.id} className="rs-cal-row rs-cal-unit">
                          <div className="rs-cal-name flex items-center justify-between gap-2 text-sm"><bdi className="truncate text-muted">{u.assetTag}</bdi>{u.status === "MAINTENANCE" && <span className="text-xs font-semibold text-danger">{t("cal.state.MAINTENANCE")}</span>}</div>
                          <div className="relative" style={{ minHeight: `${lanes * 2.25 + .5}rem` }}>
                            {/* Pointer shortcut only: the "Block time" button does the same from the keyboard. */}
                            <div className="absolute inset-0 grid" style={columns}>
                              {Array.from({ length: cols }, (_, i) => <div key={i} data-now={isNow(i) || undefined} title={t("cal.block")} onClick={() => setBlock({ day: day ? start : dateOf(i), unitId: u.id })} className="rs-cal-cell cursor-pointer hover:bg-accent" />)}
                            </div>
                            {bars.map(({ a, lane, start: s, width }) => (
                              <button key={a.id} type="button" onClick={() => setPicked(a)} title={describe(a)} className={`rs-cal-bar ${STATE_STYLE[a.state]}`}
                                style={{ insetInlineStart: `calc(${s}% + 3px)`, width: `calc(${width}% - 6px)`, top: `${lane * 2.25 + .25}rem` }}>
                                <span className="truncate">{view !== "month" && `${pkClock(a.occupiedFrom)} · `}{text(a)}</span>
                                <span className="sr-only">, {describe(a)}</span>
                              </button>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </div>
          <ul className="flex flex-wrap items-center gap-x-5 gap-y-3 border-t border-line px-5 py-4 text-xs" aria-label={t("cal.legend")}>
            {(Object.keys(STATE_STYLE) as State[]).map((s) => <li key={s} className="flex items-center gap-2"><span aria-hidden className={`inline-block h-3.5 w-6 rounded ${STATE_STYLE[s]}`} />{t(`cal.state.${s}` as MessageKey)}</li>)}
            <li className="ms-auto text-muted">{t("cal.timesNote")}</li>
          </ul>
        </div>
      )}

      {/* Phones get a day-by-day agenda: a seven-column grid is unreadable there. */}
      {cal.data && units.length > 0 && (
        <section aria-labelledby="entries" className="md:hidden">
          <h2 id="entries" className="sr-only">{t("cal.entries")}</h2>
          {!agenda.length && <div className="rs-quiet"><CalendarDays size={26} strokeWidth={1.7} aria-hidden /><p>{t("cal.none")}</p></div>}
          {[...new Set(agenda.map((x) => x.day))].sort().map((d) => (
            <div key={d} className="mb-6">
              <h3 className="mb-2 font-bold">{format({ weekday: "long", day: "numeric", month: "short" }, d)}</h3>
              <ul className="grid grid-cols-1 gap-2">{agenda.filter((x) => x.day === d).map(({ a }) => (
                <li key={a.id}>
                  <button type="button" onClick={() => setPicked(a)} className="flex w-full items-center gap-3 rounded-2xl border border-line p-3 text-start">
                    <Thumb photos={[unitOf(a.unitId)?.listing.cover ? { path: unitOf(a.unitId)!.listing.cover!, slug: unitOf(a.unitId)!.listing.slug } : null]} className="size-12" />
                    <span className="min-w-0 flex-1 text-sm"><span className="block truncate font-semibold">{unitOf(a.unitId)?.listing.titleEn}</span><span className="block truncate text-muted">{pkClock(a.occupiedFrom)} · {text(a)}</span></span>
                    <Pill className={STATE_STYLE[a.state]}>{t(`cal.state.${a.state}` as MessageKey)}</Pill>
                  </button>
                </li>
              ))}</ul>
            </div>
          ))}
        </section>
      )}

      <Sheet title={t("cal.blockTitle")} closeLabel={t("common.close")} open={!!block} onOpenChange={(v) => !v && setBlock(null)}>
        {block && <BlockForm units={units} defaultDate={block.day} unitId={block.unitId} onDone={() => { setBlock(null); qc.invalidateQueries({ queryKey: ["calendar"] }); }} />}
      </Sheet>
      <Sheet title={picked ? text(picked) : ""} closeLabel={t("common.close")} open={!!picked} onOpenChange={(v) => { if (!v) { setPicked(null); unblock.reset(); } }}>
        {picked && (
          <div className="space-y-6">
            <div className="flex items-center gap-4">
              <Thumb photos={[unitOf(picked.unitId)?.listing.cover ? { path: unitOf(picked.unitId)!.listing.cover!, slug: unitOf(picked.unitId)!.listing.slug } : null]} className="size-20" />
              <div className="min-w-0"><p className="font-bold">{unitOf(picked.unitId)?.listing.titleEn}</p><bdi className="text-sm text-muted">{unitOf(picked.unitId)?.assetTag}</bdi>
                <div className="mt-1">{picked.booking ? <StatusBadge status={picked.booking.status} prefix="bs" /> : <Pill className={STATE_STYLE[picked.state]}>{t(`cal.state.${picked.state}` as MessageKey)}</Pill>}</div></div>
            </div>
            <dl className="rs-facts">
              <div><dt>{t("td.out")}</dt><dd>{when(picked.booking?.startAt ?? picked.occupiedFrom, t)}</dd></div>
              <div><dt>{t("td.back")}</dt><dd>{when(picked.booking?.endAt ?? picked.occupiedUntil, t)}</dd></div>
              {picked.booking && <div><dt>{t("ord.ref")}</dt><dd><bdi>{picked.booking.reference}</bdi></dd></div>}
              {picked.booking && <div><dt>{t("cal.held")}</dt><dd>{when(picked.occupiedFrom, t)} – {when(picked.occupiedUntil, t)}</dd></div>}
            </dl>
            {picked.booking && <Button asChild size="large" className="w-full"><Link href={`/owner/orders/${picked.booking.id}`}>{t("td.a.OPEN")}<ArrowUpRight size={17} className="rtl:-scale-x-100" aria-hidden /></Link></Button>}
            {!picked.booking && (picked.state === "MAINTENANCE" || picked.state === "BLOCKED") && (
              <><p className="text-sm text-muted">{t("cal.removeConfirm")}</p><Button variant="danger" size="large" className="w-full" loading={unblock.isPending} onClick={() => unblock.mutate(picked.id)}>{t("cal.remove")}</Button></>
            )}
            {unblock.isError && <Alert tone="error">{unblock.error.message}</Alert>}
          </div>
        )}
      </Sheet>
    </div>
  );
}

type Conflict = { id: string; unitId: string; state: State; occupiedFrom: string; occupiedUntil: string };

function BlockForm({ units, defaultDate, unitId, onDone }: { units: Unit[]; defaultDate: string; unitId?: string; onDone: () => void }) {
  const { t } = useI18n();
  const [kind, setKind] = useState<"MAINTENANCE" | "BLOCKED">("MAINTENANCE");
  const [picked, setPicked] = useState<string[]>(unitId ? [unitId] : []);
  const [fromV, setFromV] = useState(`${defaultDate}T09:00`);
  const [untilV, setUntilV] = useState(`${defaultDate}T18:00`);
  const [reason, setReason] = useState("");
  const [result, setResult] = useState<{ ok: boolean; conflicts: Conflict[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const dtf = new Intl.DateTimeFormat("en-PK", { timeZone: "Asia/Karachi", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
  const unitName = (id: string) => {
    const u = units.find((x) => x.id === id);
    return u ? `${u.listing.titleEn} · ${u.assetTag}` : "";
  };

  const submit = useMutation({
    mutationFn: (dryRun: boolean) => {
      const from = localInputToUtc(fromV);
      const until = localInputToUtc(untilV);
      return api<{ ok?: boolean; conflicts?: Conflict[] }>("/owner/blocks", {
        method: "POST",
        body: JSON.stringify({ unitIds: picked, from: from.toISOString(), until: until.toISOString(), kind, reason: reason.trim() || undefined, dryRun }),
      });
    },
    onSuccess: (r, dryRun) => {
      if (dryRun) setResult({ ok: !!r.ok, conflicts: r.conflicts ?? [] });
      else onDone();
    },
    onError: (e) => {
      if (e instanceof ApiRequestError && e.status === 409) {
        const body = e.body as unknown as { conflicts?: Conflict[] } | null;
        setResult({ ok: false, conflicts: body?.conflicts ?? [] });
      } else setError((e as Error).message);
    },
  });

  const go = (dryRun: boolean) => {
    setError(null);
    if (!picked.length) return setError(t("cal.pickUnits"));
    if (localInputToUtc(untilV) <= localInputToUtc(fromV)) return setError(t("cal.badRange"));
    submit.mutate(dryRun);
  };
  const changed = () => setResult(null);

  return (
    <div className="space-y-5">
      <div className="grid gap-3">
        <label className="min-w-0 text-sm font-semibold">{t("cal.kind")}
          <select className={`${inputStyles} mt-1.5 font-normal`} value={kind} onChange={(e) => { setKind(e.target.value as typeof kind); changed(); }}>
            <option value="MAINTENANCE">{t("cal.state.MAINTENANCE")}</option>
            <option value="BLOCKED">{t("cal.state.BLOCKED")}</option>
          </select>
        </label>
        <label className="min-w-0 text-sm font-semibold">{t("cal.from")}
          <input type="datetime-local" className={`${inputStyles} mt-1.5 font-normal`} value={fromV} onChange={(e) => { setFromV(e.target.value); changed(); }} />
        </label>
        <label className="min-w-0 text-sm font-semibold">{t("cal.until")}
          <input type="datetime-local" className={`${inputStyles} mt-1.5 font-normal`} value={untilV} onChange={(e) => { setUntilV(e.target.value); changed(); }} />
        </label>
      </div>
      <fieldset>
        <legend className="mb-2 text-sm font-semibold">{t("cal.units")}</legend>
        <div className="grid max-h-64 gap-2 overflow-y-auto p-0.5 ">
          {units.map((u) => (
            <label key={u.id} className="rs-choice text-sm">
              <input type="checkbox" checked={picked.includes(u.id)}
                onChange={(e) => { setPicked(e.target.checked ? [...picked, u.id] : picked.filter((x) => x !== u.id)); changed(); }} />
              <span className="truncate">{u.listing.titleEn} · {u.assetTag}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <label className="block text-sm font-semibold">{t("cal.reason")}
        <input className={`${inputStyles} mt-1.5 font-normal`} maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      <p className="text-xs text-muted">{t("cal.timesNote")}</p>
      {error && <Alert tone="error">{error}</Alert>}
      {result && (result.ok ? <Alert tone="success">{t("cal.noConflicts")}</Alert> : (
        <Alert tone="pending">
          <p>{fmt(t("cal.conflicts"), { n: result.conflicts.length })}</p>
          <ul className="mt-1 list-inside list-disc">
            {result.conflicts.map((c) => <li key={c.id}>{t(`cal.state.${c.state}` as MessageKey)} · {unitName(c.unitId)} · {dtf.format(new Date(c.occupiedFrom))} – {dtf.format(new Date(c.occupiedUntil))}</li>)}
          </ul>
        </Alert>
      ))}
      <div className="flex gap-2">
        <Button variant="ghost" onClick={() => go(true)} disabled={submit.isPending} loading={submit.isPending && submit.variables === true}>{t("cal.check")}</Button>
        <Button onClick={() => go(false)} disabled={submit.isPending || !result?.ok} loading={submit.isPending && submit.variables === false}>{t("cal.save")}</Button>
      </div>
    </div>
  );
}
