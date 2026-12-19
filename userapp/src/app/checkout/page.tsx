"use client";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Clock3, FileText, HandCoins, LockKeyhole, LogIn, MapPin, ShieldCheck, PackageCheck, Truck, Undo2, type LucideIcon } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useQueries, useQuery } from "@tanstack/react-query";
import { CITIES, isOpenAt, WEEKDAYS, type ListingDetail, type PackageView, type QuoteView } from "@rentsathi/shared";
import { api, ApiRequestError } from "@/lib/api";
import { useMe } from "@/lib/auth";
import { checkoutHref, newKey, postIdem, type Fulfillment, type PaymentSession, type Slot } from "@/lib/booking";
import { fmt, money, pkDateTime, titleOf } from "@/lib/format";
import { useI18n } from "@/components/i18n-provider";
import { SignInPrompt } from "@/components/page-head";
import { Alert, Button, Card, Field, inputStyles, RequiredMark, PageLoading } from "@/components/ui";
import { methodKey, Row } from "@/components/availability";
import { Stepper } from "@/components/stepper";
import { Thumb } from "@/components/workspace/thumb";
import { canStart, defaultWin, HOURS, WindowPicker, winRange, type Win } from "@/components/window-picker";

const HOUR = 3_600_000;
const SLOT_REACH = 18 * HOUR;
const pkDate = (d: Date, days = 0) => new Date(d.getTime() + 5 * HOUR + days * 86_400_000).toISOString().slice(0, 10);

/** Start/end from the URL → the picker's date, hour and length (Pakistan time). */
function winFrom(start: string | null, end: string | null): Win {
  const s = start ? new Date(start) : null;
  const e = end ? new Date(end) : null;
  if (!s || !e || isNaN(+s) || isNaN(+e) || e <= s) return defaultWin();
  const local = new Date(s.getTime() + 5 * HOUR);
  return { date: local.toISOString().slice(0, 10), hour: local.getUTCHours() + local.getUTCMinutes() / 60, minutes: Math.round((+e - +s) / 60_000) };
}

type Addr = { line: string; area: string; city: string; contactName: string; contactPhone: string; notes: string; lat?: number; lng?: number; gps: boolean };
// A missing item stays missing: say so at once instead of retrying.
// A missing item is an answer. Anything else is usually the API restarting (~8 s in dev), so keep trying for ~15 s, like useMe.
const noRetry404 = (n: number, e: Error) => !(e instanceof ApiRequestError && e.status === 404) && n < 4;
const backoff = (n: number) => Math.min(1000 * 2 ** n, 8000);
type ErrBody = { message?: string; fieldErrors?: Record<string, string[]>; requote?: boolean; pickupAvailable?: boolean; alternative?: { start: string; end: string } | null; unavailable?: { title: string; needed: number; free: number }[] };

export default function CheckoutPage() {
  return <Suspense><Checkout /></Suspense>;
}

function Checkout() {
  const { t, locale } = useI18n();
  const sp = useSearchParams();
  const router = useRouter();
  const path = usePathname();
  const me = useMe();
  const listingSlug = sp.get("listing");
  const pkgSlug = sp.get("package");
  const extras = useMemo(() => (sp.get("extras") ?? "").split(",").filter(Boolean), [sp]);

  const [win, setWin] = useState<Win>(() => winFrom(sp.get("start"), sp.get("end")));
  const [qty, setQty] = useState(1);
  const [outbound, setOutbound] = useState<"PICKUP" | "DELIVERY">("PICKUP");
  const [ret, setRet] = useState<"SELF_RETURN" | "COLLECTION">("SELF_RETURN");
  const [addr, setAddr] = useState<Addr>({ line: "", area: "", city: "", contactName: "", contactPhone: "", notes: "", gps: false });
  const [outSlot, setOutSlot] = useState<string>("");
  const [retSlot, setRetSlot] = useState<string>("");
  const [quote, setQuote] = useState<QuoteView | null>(null);
  const [accepted, setAccepted] = useState(false);
  const [err, setErr] = useState<ErrBody | null>(null);
  const [busy, setBusy] = useState(false);
  const holdKey = useRef<string>(newKey());
  const quoteRequest = useRef<AbortController | null>(null);
  const submission = useRef(false);
  const policy = useRef<HTMLInputElement>(null);
  const [expired, setExpired] = useState(false);
  const [holding, setHolding] = useState(false);
  // Turned on when they ask for a price before the van details are done.
  const [showMissing, setShowMissing] = useState(false);

  useEffect(() => () => quoteRequest.current?.abort(), []);
  useEffect(() => {
    if (!quote) return;
    const timeout = setTimeout(() => setExpired(true), Math.max(0, +new Date(quote.expiresAt) - Date.now()));
    return () => clearTimeout(timeout);
  }, [quote]);

  const listing = useQuery({
    queryKey: ["listing", listingSlug],
    enabled: !!listingSlug,
    retry: noRetry404,
    retryDelay: backoff,
    queryFn: () => api<ListingDetail>(`/listings/${encodeURIComponent(listingSlug!)}`),
  });
  const pkg = useQuery({
    queryKey: ["package", pkgSlug],
    enabled: !!pkgSlug,
    retry: noRetry404,
    retryDelay: backoff,
    queryFn: () => api<PackageView>(`/packages/${encodeURIComponent(pkgSlug!)}`),
  });
  const target: Record<string, string> | null = listing.data ? { listingId: listing.data.id } : pkg.data ? { packageId: pkg.data.id } : null;
  const { start, end } = winRange(win);

  // Van slots can sit the day before the start or the day after the end.
  const days = useMemo(() => [...new Set([pkDate(start, -1), pkDate(start), pkDate(end), pkDate(end, 1)])], [start, end]);
  const ful = useQueries({
    queries: days.map((d) => ({
      queryKey: ["fulfillment", target, d],
      enabled: !!target,
      queryFn: () => api<Fulfillment>(`/fulfillment?${new URLSearchParams({ ...target!, date: d })}`),
    })),
  });
  const f = ful[0]?.data;

  // Branch hours: the renter only needs the branch open when they collect or return the items themselves.
  const openAt = useCallback((at: Date) => !f?.openingHours || isOpenAt(f.openingHours, f.closed ?? [], at), [f]);
  const hoursOk = useCallback((w: Win) => {
    const r = winRange(w);
    return canStart(w.date, w.hour) && (outbound !== "PICKUP" || openAt(r.start)) && (ret !== "SELF_RETURN" || openAt(r.end));
  }, [openAt, outbound, ret]);
  /** Moves a chosen time onto the first open start time that day, when the branch is closed at it. */
  const fitHours = useCallback((w: Win) => {
    if (hoursOk(w)) return w;
    const h = HOURS.find((hour) => hoursOk({ ...w, hour }));
    return h === undefined ? w : { ...w, hour: h };
  }, [hoursOk]);
  const dayHours = (() => {
    if (!f?.openingHours || !Object.keys(f.openingHours).length || outbound !== "PICKUP") return null;
    if (f.closed?.includes(win.date)) return null;
    return f.openingHours[WEEKDAYS[new Date(`${win.date}T00:00:00Z`).getUTCDay()]!] ?? null;
  })();
  const allSlots = (k: "outboundSlots" | "returnSlots") => ful.flatMap((x) => x.data?.[k] ?? []);
  const outSlots = allSlots("outboundSlots").filter((s) => +new Date(s.startsAt) <= +start && +start - +new Date(s.startsAt) <= SLOT_REACH).slice(-4);
  const retSlots = allSlots("returnSlots").filter((s) => +new Date(s.startsAt) >= +end && +new Date(s.startsAt) - +end <= SLOT_REACH).slice(0, 4);
  // Online payment is switched off: every booking is paid in cash when the items change hands (pickup or delivery).
  const onPickup = true;
  const needsVan = outbound === "DELIVERY" || ret === "COLLECTION";

  // The price follows every choice. It waits only for the van details, which the server needs to price a delivery.
  const vanReady = !needsVan || [addr.line, addr.area, addr.city, addr.contactName, addr.contactPhone].every((v) => v.trim())
    && (outbound !== "DELIVERY" || !!outSlot) && (ret !== "COLLECTION" || !!retSlot);
  const missing = !needsVan ? [] : ([
    ["line", addr.line], ["area", addr.area], ["city", addr.city], ["contactName", addr.contactName], ["contactPhone", addr.contactPhone],
    ...(outbound === "DELIVERY" ? [["outSlot", outSlot]] : []), ...(ret === "COLLECTION" ? [["retSlot", retSlot]] : []),
  ] as const).filter(([, v]) => !v.trim()).map(([k]) => k as string);
  const timeReady = hoursOk(win);
  const choices = target && me.data && vanReady && timeReady ? JSON.stringify([target, qty, extras, start, end, outbound, ret, needsVan && addr, outSlot, retSlot]) : null;
  const price = useRef<() => Promise<void>>(undefined);
  // A time from the link (or a switch to pickup) that the branch is closed for moves to the first open time.
  useEffect(() => {
    const fitted = fitHours(win);
    if (fitted !== win) { setWin(fitted); setOutSlot(""); setRetSlot(""); }
  }, [fitHours, win]);

  useEffect(() => {
    if (!choices) return;
    const id = setTimeout(() => void price.current?.(), 500);
    return () => clearTimeout(id);
  }, [choices]);

  const changed = () => {
    quoteRequest.current?.abort();
    quoteRequest.current = null;
    setBusy(false);
    setQuote(null);
    setAccepted(false);
    setErr(null);
  };

  const getQuote = async () => {
    if (!target || quoteRequest.current || submission.current) return;
    const request = new AbortController();
    quoteRequest.current = request;
    setBusy(true);
    setErr(null);
    setAccepted(false);
    setQuote(null);
    try {
      const body = {
        ...(listing.data ? { items: [{ listingId: listing.data.id, quantity: qty }] } : { packageId: pkg.data!.id, extras }),
        start: start.toISOString(), end: end.toISOString(), outbound, returnMethod: ret,
        ...(needsVan ? {
          address: {
            line: addr.line, area: addr.area, city: addr.city, contactName: addr.contactName, contactPhone: addr.contactPhone,
            latitude: addr.lat ?? 0, longitude: addr.lng ?? 0, ...(addr.notes ? { notes: addr.notes } : {}),
          },
        } : {}),
        ...(outbound === "DELIVERY" && outSlot ? { outboundSlotId: outSlot } : {}),
        ...(ret === "COLLECTION" && retSlot ? { returnSlotId: retSlot } : {}),
      };
      const next = await api<QuoteView>("/quotes", { method: "POST", body: JSON.stringify(body), signal: request.signal });
      if (request.signal.aborted) return;
      setExpired(false);
      setQuote(next);
      holdKey.current = newKey();
    } catch (e) {
      if (request.signal.aborted) return;
      setErr(e instanceof ApiRequestError ? (e.body as ErrBody) ?? { message: e.message } : { message: t("search.error") });
    } finally {
      if (quoteRequest.current === request) {
        quoteRequest.current = null;
        setBusy(false);
      }
    }
  };
  useEffect(() => { price.current = getQuote; });

  if (me.isPending) return <PageLoading label={t("common.loading")} />;
  const missingItem = [listing.error, pkg.error].some((e) => e instanceof ApiRequestError && e.status === 404);
  if (!missingItem && (me.isError || listing.isError || pkg.isError)) {
    return <Alert tone="error">{t("co.loadError")} <Button variant="ghost" onClick={() => { void me.refetch(); if (listing.isError) void listing.refetch(); if (pkg.isError) void pkg.refetch(); }}>{t("common.retry")}</Button></Alert>;
  }
  if (me.data === null) {
    return <SignInPrompt icon={LogIn} title={t("co.title")} text={t("co.signIn")} next={`${path}?${sp}`} />;
  }
  if ((!listingSlug && !pkgSlug) || missingItem) return <Alert tone="error">{t("detail.notFound")}</Alert>;
  if (!target) return <PageLoading label={t("common.loading")} />;

  const title = listing.data ? titleOf(listing.data, locale) : titleOf(pkg.data!, locale);
  const lines = listing.data
    ? [`${qty} × ${titleOf(listing.data, locale)}`]
    : pkg.data!.components.filter((c) => !c.optional || extras.includes(c.listing.id)).map((c) => `${c.quantity} × ${titleOf(c.listing, locale)}`);

  const reserve = async () => {
    if (!quote || !accepted || submission.current || expired) return;
    submission.current = true;
    setHolding(true);
    setBusy(true);
    setErr(null);
    try {
      const b = await postIdem<{ bookingId: string }>("/bookings", holdKey.current, { quoteId: quote.id, policyVersion: quote.policy.version, acceptPolicy: true });
      if (onPickup) {
        await postIdem(`/bookings/${b.bookingId}/pay-on-pickup`, `cash-${holdKey.current}`);
        router.push(`/bookings/${b.bookingId}?confirmed=1`);
        return;
      }
      const pay = await postIdem<PaymentSession>(`/bookings/${b.bookingId}/payment`, `pay-${holdKey.current}`);
      const u = new URL(pay.checkoutUrl);
      router.push(`${u.pathname}${u.search}`);
    } catch (e) {
      const body = e instanceof ApiRequestError ? (e.body as ErrBody) : null;
      if (body?.requote) setQuote(null);
      setErr(body ?? { message: t("search.error") });
      submission.current = false;
      setHolding(false);
      setBusy(false);
    }
  };

  const applyAlternative = (a: { start: string; end: string }) => {
    setWin(winFrom(a.start, a.end));
    changed();
    router.replace(checkoutHref({ listing: listingSlug ?? undefined, pkg: pkgSlug ?? undefined, extras, start: new Date(a.start), end: new Date(a.end) }));
  };

  const fe = (k: string) => err?.fieldErrors?.[k]?.[0] ?? err?.fieldErrors?.[`address.${k}`]?.[0]
    ?? (showMissing && missing.includes(k) ? t(k.endsWith("Slot") ? "co.pickSlotFirst" : "co.fillThis") : undefined);
  // Asking for a price with the van details half done: point at the first gap instead of sending a form the server will refuse.
  const askPrice = () => {
    if (!vanReady) {
      setShowMissing(true);
      const el = document.querySelector<HTMLElement>(`[name="${missing[0]}"]`);
      el?.scrollIntoView({ block: "center" });
      el?.focus({ preventScroll: true });
      return;
    }
    void getQuote();
  };

  const photos = (listing.data ? [listing.data] : pkg.data!.components.map((c) => c.listing)).map((x) => (x.photo ? { path: x.photo, slug: x.slug } : null));
  const dueLabel = t(onPickup ? "co.dueAtPickup" : "co.totalDue");

  return (
    <div className="mx-auto max-w-6xl space-y-5 pb-32 md:pb-0">
      <h1 className="font-heading text-3xl font-extrabold tracking-tight sm:text-4xl">{t("co.title")}</h1>
      <div className="grid min-w-0 items-start gap-5 md:grid-cols-[minmax(0,1fr)_20rem] lg:grid-cols-[minmax(0,1fr)_24rem] lg:gap-6">
      <section className="rs-checkout-steps min-w-0">
        <fieldset disabled={holding} className="min-w-0 space-y-4 [&>*]:rounded-3xl [&>*]:border [&>*]:border-line [&>*]:bg-surface [&>*]:p-5 [&>*]:shadow-card sm:[&>*]:p-6">
        <div className="space-y-4 [&_legend]:mb-4">
          <WindowPicker step byDay={!!listing.data && !listing.data.hourlyRate} value={win}
            onChange={(w) => { setWin(fitHours(w)); setOutSlot(""); setRetSlot(""); changed(); }}
            allowHour={(hour) => hoursOk({ ...win, hour })}
            hoursNote={outbound === "PICKUP" && f?.openingHours && Object.keys(f.openingHours).length ? (
              <p className="flex items-center gap-2 text-sm text-muted">
                <Clock3 size={15} className="shrink-0 text-primary" aria-hidden />
                {dayHours ? fmt(t("when.branchOpen"), { from: clock(dayHours.open, locale), to: clock(dayHours.close, locale) }) : t("when.branchClosedDay")}
              </p>
            ) : null} />
          <p className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-xl bg-canvas px-4 py-3 text-sm text-muted">{t("when.returns")} <strong className="font-semibold text-ink">{pkDateTime(end, locale)}</strong></p>
          {fe("start") && <Alert tone="error">{fe("start")}</Alert>}
          {fe("end") && <Alert tone="error">{fe("end")}</Alert>}
          {listing.data && (
            <div className="flex items-center justify-between gap-4 rounded-2xl border border-line bg-canvas px-4 py-3">
              <span className="font-semibold">{t("co.quantity")}</span>
              <Stepper label={t("co.quantity")} value={qty} onChange={(n) => { setQty(n); changed(); }} />
            </div>
          )}
        </div>

        <div className="space-y-5">
          <h2 className="rs-step-title">{t("co.how")}</h2>
          <fieldset>
            <legend className="mb-2.5 text-xs font-semibold tracking-wide text-muted uppercase">{t("co.getting")}</legend>
            <div className="grid gap-2.5 sm:grid-cols-2">
              <Choice name="out" icon={PackageCheck} checked={outbound === "PICKUP"} onChange={() => { setOutbound("PICKUP"); changed(); }} label={t("co.pickup")} disabled={f && !f.selfPickup} />
              <Choice name="out" icon={Truck} checked={outbound === "DELIVERY"} onChange={() => { setOutbound("DELIVERY"); changed(); }} label={fmt(t("co.delivery"), { fee: money(f?.deliveryFee ?? 0) })} disabled={!f?.delivery} />
            </div>
          </fieldset>
          <fieldset>
            <legend className="mb-2.5 text-xs font-semibold tracking-wide text-muted uppercase">{t("co.returning")}</legend>
            <div className="grid gap-2.5 sm:grid-cols-2">
              <Choice name="ret" icon={Undo2} checked={ret === "SELF_RETURN"} onChange={() => { setRet("SELF_RETURN"); changed(); }} label={t("co.selfReturn")} disabled={f && !f.selfPickup} />
              <Choice name="ret" icon={Truck} checked={ret === "COLLECTION"} onChange={() => { setRet("COLLECTION"); changed(); }} label={fmt(t("co.collection"), { fee: money(f?.deliveryFee ?? 0) })} disabled={!f?.delivery} />
            </div>
          </fieldset>
          {f && !f.delivery && <p className="text-sm text-muted">{t("co.noDelivery")}</p>}
          {f?.delivery && <p className="flex items-center gap-2 text-sm text-muted"><MapPin size={15} className="shrink-0 text-primary" aria-hidden />{fmt(t("co.radius"), { km: f.serviceRadiusKm, area: `${f.area}, ${f.city}` })}</p>}
          {fe("outbound") && <p className="text-sm text-danger">{fe("outbound")}</p>}
        </div>

        {needsVan && (
          <div className="space-y-4">
            <h2 className="rs-step-title">{t(outbound === "DELIVERY" ? "co.address" : "co.collectAddress")}</h2>
            <Field required label={t("co.addrLine")} name="line" value={addr.line} error={fe("line")} onChange={(e) => { setAddr({ ...addr, line: e.target.value }); changed(); }} />
            <div className="grid gap-3 sm:grid-cols-2">
              <Field required label={t("co.addrArea")} name="area" value={addr.area} error={fe("area")} onChange={(e) => { setAddr({ ...addr, area: e.target.value }); changed(); }} />
              <label className="block space-y-1.5">
                <span className="block text-sm font-semibold">{t("co.addrCity")}<RequiredMark /></span>
                <select name="city" className={inputStyles} value={addr.city} aria-invalid={!!fe("city")}
                  onChange={(e) => {
                    const c = CITIES.find((x) => x.nameEn === e.target.value);
                    setAddr({ ...addr, city: e.target.value, ...(addr.gps ? {} : { lat: c?.lat, lng: c?.lng }) });
                    changed();
                  }}>
                  <option value="">{t("search.chooseCity")}</option>
                  {CITIES.map((c) => <option key={c.slug} value={c.nameEn}>{locale === "ur" ? c.nameUr : c.nameEn}</option>)}
                </select>
                {fe("city") && <span className="block text-sm text-danger">{fe("city")}</span>}
              </label>
            </div>
            <GpsButton gps={addr.gps} onPlace={(lat, lng) => { setAddr({ ...addr, lat, lng, gps: true }); changed(); }} />
            <div className="grid gap-3 sm:grid-cols-2">
              <Field required label={t("co.contactName")} name="contactName" autoComplete="name" value={addr.contactName} error={fe("contactName")} onChange={(e) => { setAddr({ ...addr, contactName: e.target.value }); changed(); }} />
              <Field required label={t("co.contactPhone")} name="contactPhone" type="tel" inputMode="tel" autoComplete="tel" placeholder="03001234567" value={addr.contactPhone} error={fe("contactPhone")} onChange={(e) => { setAddr({ ...addr, contactPhone: e.target.value }); changed(); }} />
            </div>
            <Field label={t("co.notes")} name="notes" value={addr.notes} onChange={(e) => { setAddr({ ...addr, notes: e.target.value }); changed(); }} />
            {fe("address") && (
              <Alert tone="error">
                <p>{fe("address")}</p>
                {err?.pickupAvailable && <Button variant="ghost" className="mt-2" onClick={() => { setOutbound("PICKUP"); setRet("SELF_RETURN"); changed(); }}>{t("co.tryPickup")}</Button>}
              </Alert>
            )}

            {outbound === "DELIVERY" && <SlotPicker name="outSlot" legend={t("co.outSlot")} slots={outSlots} value={outSlot} error={fe("outboundSlotId") ?? fe("outSlot")} onChange={(v) => { setOutSlot(v); changed(); }} />}
            {ret === "COLLECTION" && <SlotPicker name="retSlot" legend={t("co.retSlot")} slots={retSlots} value={retSlot} error={fe("returnSlotId") ?? fe("retSlot")} onChange={(v) => { setRetSlot(v); changed(); }} />}
          </div>
        )}

          <div>
          <fieldset>
            <legend className="rs-step-title mb-5">{t("co.pay.title")}</legend>
            <div className="grid gap-2.5">
              <Choice name="pay" icon={HandCoins} checked onChange={() => setErr(null)} label={t("pm.ON_PICKUP")} hint={t("co.pay.pickupHint")} />
            </div>
          </fieldset>
          </div>
        </fieldset>
      </section>

      <aside className="md:sticky md:top-28">
        <Card className="space-y-4 rounded-[1.75rem] shadow-lift">
          <div className="-mx-[clamp(1rem,2vw,1.5rem)] -mt-[clamp(1rem,2vw,1.5rem)] flex items-center gap-4 rounded-t-[1.75rem] border-b border-line bg-canvas/60 p-[clamp(1rem,2vw,1.5rem)]">
            <Thumb photos={photos} className="size-18 rounded-2xl" />
            <div className="min-w-0">
              <p className="font-heading leading-snug font-bold">{title}</p>
              {pkg.data ? <ul className="mt-1 text-sm text-muted">{lines.map((l) => <li key={l}>{l}</li>)}</ul> : <p className="mt-1 text-sm text-muted">{listing.data!.ownerName} · {listing.data!.area}</p>}
            </div>
          </div>
          <h2 className="font-heading text-lg font-bold">{t("co.summary")}</h2>
          {timeReady && !quote && (!err || !vanReady) && <p role="status" className={`text-sm text-muted ${vanReady ? "motion-safe:animate-pulse" : ""}`}>{t(vanReady ? "co.pricing" : "co.priceNeeds")}</p>}
          {err && vanReady && !fe("address") && (
            <Alert tone={err.requote || err.unavailable ? "pending" : "error"}>
              <p>{err.requote ? t("co.requote") : err.message}</p>
              {err.unavailable?.map((u) => <p key={u.title}>{fmt(t("co.short"), { item: u.title, free: u.free, need: u.needed })}</p>)}
              {err.alternative && (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <span>{fmt(t("co.alternative"), { when: pkDateTime(err.alternative.start, locale) })}</span>
                  <Button variant="ghost" onClick={() => applyAlternative(err.alternative!)}>{t("co.useAlternative")}</Button>
                </div>
              )}
            </Alert>
          )}
          {quote && (
            <div className="space-y-3" aria-live="polite">
              {expired && <Alert tone="pending">{t("co.requote")}</Alert>}
              <dl className="space-y-2.5 rounded-2xl border border-line bg-canvas p-4 text-sm">
                {quote.lines.map((l) => <Row key={l.listingId} label={`${l.quantity} × ${l.title} (${t(methodKey(l.method))})`} value={money(l.rent)} />)}
                {quote.discount > 0 && <Row label={t("price.discount")} value={`− ${money(quote.discount)}`} />}
                {quote.deliveryFee > 0 && <Row label={t("co.deliveryFee")} value={money(quote.deliveryFee)} />}
                {quote.collectionFee > 0 && <Row label={t("co.collectionFee")} value={money(quote.collectionFee)} />}
                <Row label={t("co.total")} value={money(quote.total)} />
                <Row label={t("price.deposit")} value={money(quote.deposit)} />
                <Row strong label={dueLabel} value={money(quote.totalDue)} />
              </dl>
              <ul className="space-y-1.5 text-xs text-muted">
                <li className="flex items-start gap-2"><ShieldCheck size={14} className="mt-px shrink-0 text-primary" aria-hidden />{t("co.depositNote")}</li>
                <li className="flex items-start gap-2"><Clock3 size={14} className="mt-px shrink-0 text-primary" aria-hidden />{fmt(t("co.quoteExpires"), { time: pkDateTime(quote.expiresAt, locale) })}</li>
              </ul>

              {/* Rental policy: a tidy accordion with one line per rule */}
              <details className="group overflow-hidden rounded-2xl border border-line bg-surface text-sm">
                <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-3 transition-colors hover:bg-canvas [&::-webkit-details-marker]:hidden">
                  <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-accent text-primary"><FileText size={16} aria-hidden /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-xs text-muted">{t("co.policy")}</span>
                    <span className="block truncate font-semibold">{quote.policy.title}</span>
                  </span>
                  <ChevronDown size={17} className="shrink-0 text-muted transition-transform group-open:rotate-180" aria-hidden />
                </summary>
                <ul className="space-y-2 border-t border-line bg-canvas/60 px-4 py-3.5">
                  {quote.policy.body.split("\n").map((line) => line.trim()).filter(Boolean).map((line) => (
                    <li key={line} className="flex items-start gap-2.5 text-muted"><Check size={15} strokeWidth={2.5} className="mt-0.5 shrink-0 text-primary" aria-hidden /><span>{line}</span></li>
                  ))}
                </ul>
              </details>

              <label className={`flex cursor-pointer items-start gap-3 rounded-2xl border px-4 py-3.5 text-sm transition-colors has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-primary/25 ${accepted ? "border-primary bg-accent" : "border-line bg-surface hover:border-primary/50"} ${holding || expired ? "pointer-events-none opacity-60" : ""}`}>
                <input ref={policy} type="checkbox" className="peer sr-only" disabled={holding || expired} checked={accepted} onChange={(e) => setAccepted(e.target.checked)} />
                <span aria-hidden className={`mt-0.5 grid size-5 shrink-0 place-items-center rounded-md border-2 transition-colors ${accepted ? "border-primary bg-primary text-primary-fg" : "border-line bg-surface"}`}>
                  {accepted && <Check size={13} strokeWidth={3.5} />}
                </span>
                <span className="min-w-0">
                  <span className="block font-semibold">{t("co.acceptShort")}</span>
                  <span className="mt-0.5 block text-xs text-muted">{fmt(t("co.policyVersion"), { v: quote.policy.version })}</span>
                </span>
              </label>
            </div>
          )}
          <div className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-surface px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 shadow-lg md:static md:border-0 md:bg-transparent md:p-0 md:shadow-none">
            {quote && !expired && <p className="mb-2 flex flex-wrap justify-between gap-1 text-sm font-semibold md:hidden">
              {dueLabel}<bdi>{money(quote.totalDue)}</bdi>
            </p>}
            {quote && !expired
              ? <Button size="large" className="w-full" disabled={busy || !timeReady} onClick={() => {
                // Not ticked yet: take them to the box instead of showing a dead button.
                if (accepted) return void reserve();
                policy.current?.scrollIntoView({ block: "center" });
                policy.current?.focus();
              }}>{busy ? t("common.loading") : t(onPickup ? "co.confirm" : "co.reserve")}</Button>
              : <Button size="large" className="w-full" disabled={busy || !timeReady} onClick={askPrice}>{busy ? t("common.loading") : t("co.getQuote")}</Button>}
          </div>
          <p className="flex items-start gap-2 text-xs text-muted"><LockKeyhole size={14} className="mt-0.5 shrink-0" aria-hidden />{t("co.invoiceNote")}</p>
        </Card>
      </aside>
      </div>
    </div>
  );
}

function Choice({ name, icon: Icon, checked, onChange, label, hint, disabled }: { name: string; icon: LucideIcon; checked: boolean; onChange: () => void; label: string; hint?: string; disabled?: boolean }) {
  return (
    <label className="rs-choice">
      <Icon size={20} className="shrink-0 text-primary" aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="block font-semibold">{label}</span>
        {hint && <span className="mt-0.5 block text-sm text-muted">{hint}</span>}
      </span>
      <input type="radio" name={name} checked={checked} disabled={disabled} onChange={onChange} />
    </label>
  );
}

function SlotPicker({ name, legend, slots, value, onChange, error }: { name: string; legend: string; slots: Slot[]; value: string; onChange: (v: string) => void; error?: string }) {
  const { t } = useI18n();
  const time = (iso: string) => new Intl.DateTimeFormat("en-PK", { timeZone: "Asia/Karachi", hour: "numeric", minute: "2-digit" }).format(new Date(iso));
  return (
    <fieldset className="space-y-2">
      <legend className="mb-2 text-sm font-semibold">{legend}</legend>
      {slots.length === 0 ? <p className="text-sm text-muted">{t("co.noSlots")}</p> : (
        <div className="grid gap-2 lg:grid-cols-2">
          {slots.map((s) => (
            <label key={s.id} className="rs-choice text-sm">
              <input type="radio" name={name} checked={value === s.id} disabled={s.remaining === 0} onChange={() => onChange(s.id)} />
              <span>{pkDateTime(s.startsAt).replace(/,?\s[\d:]+\s?[ap]m$/i, "")} {time(s.startsAt)}–{time(s.endsAt)}</span>
              <span className="ms-auto text-xs text-muted">{s.remaining === 0 ? t("co.slotFull") : fmt(t("co.slotLeft"), { n: s.remaining })}</span>
            </label>
          ))}
        </div>
      )}
      {error && <p className="text-sm text-danger">{error}</p>}
    </fieldset>
  );
}

function GpsButton({ gps, onPlace }: { gps: boolean; onPlace: (lat: number, lng: number) => void }) {
  const { t } = useI18n();
  const [state, setState] = useState<"idle" | "locating" | "denied">("idle");
  const locate = () => {
    if (!navigator.geolocation) return setState("denied");
    setState("locating");
    navigator.geolocation.getCurrentPosition(
      (p) => { setState("idle"); onPlace(+p.coords.latitude.toFixed(5), +p.coords.longitude.toFixed(5)); },
      () => setState("denied"),
      { timeout: 10_000 },
    );
  };
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <Button variant="ghost" type="button" onClick={locate} disabled={state === "locating"}>{t("co.useLocation")}</Button>
      {gps ? <span className="text-success">✓ {t("co.locationSet")}</span> : <span className="text-muted">{state === "denied" ? t("co.gpsDenied") : t("co.locationNeeded")}</span>}
    </div>
  );
}

/** "18:00" → "6:00 pm", in the same style as the start-time list. */
function clock(hhmm: string, locale: string) {
  const [h, m] = hhmm.split(":").map(Number);
  return new Intl.DateTimeFormat(locale === "ur" ? "ur-PK" : "en-PK", { hour: "numeric", minute: "2-digit", timeZone: "UTC" }).format(new Date(Date.UTC(2000, 0, 1, h, m)));
}
