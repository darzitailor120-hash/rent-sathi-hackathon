"use client";
import { useState, type ReactNode } from "react";
import Link from "next/link";
import { Package } from "lucide-react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { useMe } from "@/lib/auth";
import { statusKey, STATUS_TONE, type BookingRow } from "@/lib/booking";
import { fmt, money } from "@/lib/format";
import { dayLabel, pkDayOf, whenIn } from "@/lib/tasks";
import { useI18n } from "@/components/i18n-provider";
import { EmptyState, PageHead, SignInPrompt } from "@/components/page-head";
import { Thumb } from "@/components/workspace/thumb";
import { Alert, Button, PageLoading, Pill } from "@/components/ui";

const TABS = ["current", "past", "cancelled"] as const;
type List = "active" | "upcoming" | "past" | "cancelled";

function useBookings(list: List, enabled: boolean) {
  return useInfiniteQuery({
    queryKey: ["bookings", list],
    enabled,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => api<{ items: BookingRow[]; nextCursor: string | null }>(`/bookings?tab=${list}${pageParam ? `&cursor=${pageParam}` : ""}`),
    getNextPageParam: (p) => p.nextCursor,
  });
}

export default function BookingsPage() {
  const { t } = useI18n();
  const me = useMe();
  const [tab, setTab] = useState<(typeof TABS)[number]>("current");
  const on = (x: string) => !!me.data && tab === x;
  const active = useBookings("active", on("current"));
  const upcoming = useBookings("upcoming", on("current"));
  const past = useBookings("past", on("past"));
  const cancelled = useBookings("cancelled", on("cancelled"));

  if (me.data === null) return <SignInPrompt icon={Package} title={t("bk.title")} text={t("account.signedOut")} next="/bookings" />;
  const shown = tab === "current" ? [active, upcoming] : [tab === "past" ? past : cancelled];
  const rows = (q: (typeof shown)[number]) => q.data?.pages.flatMap((p) => p.items) ?? [];
  const failed = shown.find((q) => q.isError);

  return (
    <div className="mx-auto max-w-4xl space-y-7">
      <PageHead title={t("bk.title")} />
      <div role="group" aria-label={t("bk.title")} className="rs-linetabs">
        {TABS.map((x) => <button key={x} type="button" aria-pressed={tab === x} onClick={() => setTab(x)}>{t(`bk.tab.${x}`)}</button>)}
      </div>
      {failed && <Alert tone="error">{t("search.error")} <Button variant="ghost" onClick={() => shown.forEach((q) => q.refetch())}>{t("common.retry")}</Button></Alert>}
      {!failed && shown.some((q) => q.isPending) ? <PageLoading label={t("common.loading")} />
        : !failed && shown.every((q) => !rows(q).length) && <EmptyState icon={Package} text={t("bk.empty")} href="/search" action={t("bk.browse")} />}
      {shown.map((q, i) => rows(q).length > 0 && (
        <Group key={`${tab}${i}`} title={tab === "current" ? t(i ? "bk.soon" : "bk.now") : undefined}>
          <ul className="grid grid-cols-1 gap-3">{rows(q).map((b) => <Trip key={b.id} b={b} />)}</ul>
          {q.hasNextPage && <div className="text-center"><Button variant="ghost" onClick={() => q.fetchNextPage()} disabled={q.isFetchingNextPage}>{t("bk.more")}</Button></div>}
        </Group>
      ))}
    </div>
  );
}

const Group = ({ title, children }: { title?: string; children: ReactNode }) => <section className="space-y-4">{title && <h2 className="text-xl font-bold">{title}</h2>}{children}</section>;

/** One rental: the photo, and the next thing that happens to it. */
function Trip({ b }: { b: BookingRow }) {
  const { t } = useI18n();
  const late = b.status === "ACTIVE" && Date.parse(b.endAt) < Date.now();
  const before = b.status === "CONFIRMED" || b.status === "READY";
  const next = b.status === "HELD" ? t("bk.row.pay")
    : before ? fmt(t(b.outbound === "DELIVERY" ? "bk.row.deliver" : "bk.row.pickup"), { when: whenIn(b.startAt, t) })
      : b.status === "ACTIVE" ? fmt(t(late ? "bk.row.late" : b.returnMethod === "COLLECTION" ? "bk.row.fetch" : "bk.row.return"), { when: whenIn(b.endAt, t) })
        : fmt(t("bk.row.dates"), { from: dayLabel(pkDayOf(b.startAt), t), to: dayLabel(pkDayOf(b.endAt), t) });
  return (
    <li className="rs-trip-card">
      <Thumb photos={b.photos} className="size-24 rounded-2xl sm:size-28" />
      <div className="min-w-0 space-y-1">
        <Pill className={STATUS_TONE[b.status]}>{t(statusKey(b.status))}</Pill>
        <Link href={`/bookings/${b.id}`} className="block font-heading text-lg leading-snug font-bold after:absolute after:inset-0 after:rounded-2xl">{b.title.replace(/^1 × /, "")}</Link>
        <p className={`font-medium ${late ? "text-danger" : ""}`}>{next}</p>
        <p className="text-sm text-muted">{b.supplier} · {b.area}, {b.city}</p>
      </div>
      <p><strong className="text-lg font-bold"><bdi>{money(b.totalDue)}</bdi></strong><span className="text-sm text-muted">{t(`pm.${b.paymentMethod}`)}</span></p>
    </li>
  );
}
