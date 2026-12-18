"use client";
import { Suspense, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Check } from "lucide-react";
import { LazyMotion, domAnimation, useReducedMotion } from "motion/react";
import * as m from "motion/react-m";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { countdown, type BookingView } from "@/lib/booking";
import { fmt, money, pkDateTime } from "@/lib/format";
import { useI18n } from "@/components/i18n-provider";
import { Alert, Button, buttonStyles, Card, PageLoading } from "@/components/ui";

type Session = {
  reference: string; bookingId: string; amount: number; currency: string; status: "PENDING" | "SUCCEEDED" | "FAILED" | "VOIDED"; holdExpiresAt: string;
  extension: { id: string; status: "HELD" | "PAID" | "EXPIRED" | "CANCELLED"; newEnd: string } | null;
};

export default function PayPage() {
  return <Suspense><Pay /></Suspense>;
}

/**
 * Stand-in for a provider's hosted payment page (booking or extension). Pressing a button makes the API
 * deliver a signed provider event to its own webhook; this page then waits for the result, like a return URL.
 */
function Pay() {
  const { t, locale } = useI18n();
  const session = useSearchParams().get("session") ?? "";
  const [sent, setSent] = useState<"success" | "fail" | null>(null);
  const [error, setError] = useState(false);
  const submitting = useRef(false);
  const reduceMotion = useReducedMotion();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const s = useQuery({
    queryKey: ["pay-session", session],
    enabled: !!session,
    queryFn: () => api<Session>(`/dev/payments/${encodeURIComponent(session)}`),
    refetchInterval: (q) => (sent && q.state.data?.status === "PENDING" ? 1000 : false),
  });
  const b = useQuery({
    queryKey: ["booking", s.data?.bookingId],
    enabled: !!s.data,
    queryFn: () => api<BookingView>(`/bookings/${s.data!.bookingId}`),
    refetchInterval: (q) => (sent && !s.data?.extension && q.state.data?.status === "HELD" ? 1000 : false),
  });

  const complete = async (outcome: "success" | "fail") => {
    if (submitting.current || sent) return;
    submitting.current = true;
    setError(false);
    setSent(outcome);
    try {
      const result = await api<{ delivered: boolean }>(`/dev/payments/${encodeURIComponent(session)}/complete`, { method: "POST", body: JSON.stringify({ outcome }) });
      if (!result.delivered) throw new Error("Payment event was not accepted");
      await Promise.all([s.refetch(), b.refetch()]);
      if (outcome === "fail") setSent(null);
    } catch {
      setError(true);
      setSent(null);
    } finally {
      submitting.current = false;
    }
  };

  if (!session) return <Alert tone="error">{t("bk.notFound")}</Alert>;
  if (s.isError || b.isError) return <Alert tone="error">{t("search.error")} <Button variant="ghost" onClick={() => { void s.refetch(); if (s.data) void b.refetch(); }}>{t("common.retry")}</Button></Alert>;
  if (!s.data || !b.data) return <PageLoading label={t("common.loading")} />;
  const ext = s.data.extension;
  const left = countdown(ext ? s.data.holdExpiresAt : b.data.holdExpiresAt ?? s.data.holdExpiresAt, now);
  const done = ext ? ext.status === "PAID" : s.data.status === "SUCCEEDED" && ["CONFIRMED", "READY", "ACTIVE", "INSPECTION", "DISPUTED", "SETTLING", "COMPLETED"].includes(b.data.status);
  const gone = !done && (ext ? ext.status !== "HELD" : b.data.status !== "HELD") || (!done && left?.ms === 0);
  const failed = s.data.status === "FAILED";

  return (
    <div className="mx-auto max-w-md space-y-5">
      <header className="text-center">
        <h1 className="text-sm font-semibold text-muted">{t("pay.title")}</h1>
        <p className="mt-1 font-heading text-4xl font-extrabold tracking-tight"><span className="sr-only">{t("pay.amount")} </span><bdi>{money(s.data.amount)}</bdi></p>
        <p className="mt-2 text-sm text-muted"><bdi>{b.data.reference}</bdi></p>
        {ext && <p className="mt-1 text-sm">{fmt(t("ext.payFor"), { when: pkDateTime(ext.newEnd, locale) })}</p>}
      </header>
      <Card className="space-y-5 shadow-lift">
        <div>
          <h2 className="font-bold">{t("pay.sim")}</h2>
          <p className="mt-1 text-sm text-muted">{t("pay.simNote")}</p>
        </div>

        {done ? (
          <Alert tone="success">
            <div className="flex items-center gap-2 font-semibold">
              <LazyMotion features={domAnimation}>
                <m.span initial={reduceMotion ? false : { opacity: 0, scale: 0.8 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.16 }} aria-hidden>
                  <Check size={20} />
                </m.span>
              </LazyMotion>
              <p>{ext ? t("ext.paid") : t("pay.done")}</p>
            </div>
            <Link href={`/bookings/${b.data.id}${ext ? "" : "?confirmed=1"}`} className={`${buttonStyles()} mt-3`}>{t("pay.view")}</Link>
          </Alert>
        ) : gone ? (
          <Alert tone="pending">
            <p>{ext ? t("ext.gone") : t("pay.holdGone")}</p>
            <Link href={`/bookings/${b.data.id}`} className="mt-2 inline-flex underline">{t("pay.view")}</Link>
          </Alert>
        ) : (
          <>
            {left && <p className="rounded-xl bg-canvas px-4 py-3 text-center text-sm font-semibold tabular-nums" role="timer">{fmt(t("pay.holdLeft"), { time: left.label })}</p>}
            {error && <Alert tone="error">{t("search.error")}</Alert>}
            {failed && <Alert tone="error">{t("pay.failed")}</Alert>}
            {sent ? <p className="text-sm text-muted" role="status">{t("pay.waiting")}</p> : (
              <div className="space-y-2">
                <Button size="large" className="w-full" onClick={() => complete("success")}>{t("pay.succeed")}</Button>
                <Button variant="ghost" size="large" className="w-full" onClick={() => complete("fail")}>{t("pay.fail")}</Button>
              </div>
            )}
          </>
        )}
      </Card>
    </div>
  );
}
