"use client";
import Link from "next/link";
import { ArrowDownLeft, ArrowUpRight, ChevronRight, HandCoins } from "lucide-react";
import { fmt, money } from "@/lib/owner";
import { bucketOf, dueOf, isLate, sentence, stepOf, when, type Order, type Step } from "@/lib/tasks";
import { useI18n } from "../i18n-provider";
import { Button, Pill } from "../ui";
import { StatusBadge } from "./status-badge";
import { Thumb } from "./thumb";

export type { Order } from "@/lib/tasks";
type Doable = Exclude<Step, "WAIT_PAY" | "WAIT_REFUND">;
const doable = (s: Step | null): s is Doable => !!s && s !== "WAIT_PAY" && s !== "WAIT_REFUND";

/** Cash to take at the counter, or late: the two things that must not be missed. */
function Flags({ order }: { order: Order }) {
  const { t } = useI18n();
  const cash = order.cash?.dueAtPickup ?? 0;
  return (
    <>
      {isLate(order) && <Pill className="bg-danger-bg text-danger">{t("td.late")}</Pill>}
      {cash > 0 && <Pill className="bg-pending-bg text-pending"><HandCoins size={14} aria-hidden />{fmt(t("td.cash"), { amount: money(cash) })}</Pill>}
    </>
  );
}

/** A job on the Today page: photo, one plain sentence, and the button that does it. */
export function TaskCard({ order }: { order: Order }) {
  const { t } = useI18n();
  const step = stepOf(order);
  const act = doable(step) ? step : null;
  return (
    <article className={`rs-task ${isLate(order) ? "rs-task-late" : ""}`}>
      <Thumb photos={order.photos} className="size-20 sm:size-24" />
      <div className="min-w-0">
        <div className="mb-1 flex flex-wrap items-center gap-1.5 empty:hidden"><Flags order={order} /></div>
        <h3 className="font-heading text-base leading-snug font-bold sm:text-lg" dir="auto">
          <Link href={`/owner/orders/${order.id}`} className="after:absolute after:inset-0 hover:underline">{sentence(order, t)}</Link>
        </h3>
        <p className="mt-1 text-sm text-muted wrap-anywhere" dir="auto">{order.title}</p>
      </div>
      <Button asChild variant={act && bucketOf(order) === "now" ? "primary" : "ghost"} className="relative col-span-2 sm:col-span-1">
        <Link href={`/owner/orders/${order.id}`} aria-label={`${t(act ? `td.a.${act}` : "td.a.OPEN")}: ${order.reference}`}>{t(act ? `td.a.${act}` : "td.a.OPEN")}</Link>
      </Button>
    </article>
  );
}

/** One line of the orders table. On phones the same cells stack into a compact card. */
export function OrderRow({ order }: { order: Order }) {
  const { t } = useI18n();
  const late = isLate(order);
  const outgoing = dueOf(order) === order.startAt;
  return (
    <li className="rs-order-row group">
      <Thumb photos={order.photos} className="size-14" />
      <div className="min-w-0">
        <Link href={`/owner/orders/${order.id}`} className="line-clamp-2 font-semibold wrap-anywhere after:absolute after:inset-0 group-hover:underline" dir="auto">{order.title}</Link>
        <p className="text-sm text-muted"><span dir="auto">{order.renter}</span> · <bdi>{order.reference}</bdi></p>
      </div>
      <div className="rs-order-dates text-sm">
        <p className={`flex items-center gap-1.5 ${outgoing ? "font-semibold" : "text-muted"} ${late && outgoing ? "text-danger" : ""}`}><ArrowUpRight size={15} className="shrink-0" aria-hidden /><span className="sr-only">{t("td.out")}</span>{when(order.startAt, t)}</p>
        <p className={`flex items-center gap-1.5 ${outgoing ? "text-muted" : "font-semibold"} ${late && !outgoing ? "text-danger" : ""}`}><ArrowDownLeft size={15} className="shrink-0" aria-hidden /><span className="sr-only">{t("td.back")}</span>{when(order.endAt, t)}</p>
      </div>
      <div className="rs-order-status flex flex-wrap items-center gap-x-3 gap-y-1.5"><StatusBadge status={order.status} prefix="bs" /><Flags order={order} /></div>
      <div className="rs-order-total"><p className="font-bold tabular-nums"><bdi>{money(order.total)}</bdi></p><p className="text-xs text-muted">{t(`pm.${order.paymentMethod}`)}</p></div>
      <ChevronRight size={18} className="rs-order-go text-muted rtl:-scale-x-100" aria-hidden />
    </li>
  );
}
