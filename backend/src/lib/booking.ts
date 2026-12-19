// Booking engine: quotes, holds, payment events, expiry, cancellation and refunds (spec §6–7).
// Rules: prices are computed here only; holds lock units in a stable order inside one transaction;
// the allocations exclusion constraint is the final guard; no provider call happens inside a transaction.
import { Prisma, type Booking, type Payment, type Refund } from "@prisma/client";
import {
  applyBps, BOOKING_RULES, isOpenAt, openingHoursSchema, quoteItem, WEEKDAYS, type OpeningHours,
  type Address, type QuoteRequest, type QuoteView,
} from "@rentsathi/shared";
import { prisma } from "./db";
import { AppError } from "./errors";
import { env } from "./env";
import { audit } from "./audit";
import { CARD_INCLUDE, distanceM, isVisible } from "./cards";
import { ACTIVE_STATES, freeUnits, isOverlapError, nextCommonSlot, occupiedWindow, type Busy } from "./availability";
import { decryptJson, encryptJson } from "./secure";
import { createTasks } from "./operations";
import { ACCOUNTS, post } from "./ledger";
import { lineCommissions } from "./commission";
import * as provider from "./payments";
import { logger } from "./logger";
import { issueInvoice, pkDateTime, rupees } from "./invoice";
import { PUBLIC_INCLUDE, publicPackage } from "../routes/packages";
import { applyExtensionPayment, maybeComplete } from "./custody";

const MIN = 60_000;
const HOUR = 60 * MIN;
const PK_OFFSET = 5 * HOUR;
type Tx = Prisma.TransactionClient;

// ======================= Policy =======================

export async function activePolicy() {
  const p = await prisma.policy.findFirst({ where: { active: true }, orderBy: { createdAt: "desc" } });
  if (!p) throw new AppError("INTERNAL", "No rental policy is configured");
  return p;
}

// ======================= Delivery slots =======================

const SLOT_START_HOURS = [8, 10, 12, 14, 16, 18]; // two-hour windows, Pakistan time
const SLOT_CAPACITY = 3;
/** How far a delivery may arrive before the rental starts, or a collection happen after it ends. */
const SLOT_REACH = 18 * HOUR;

/** Creates the default windows for a branch and day if they don't exist yet. */
export async function ensureSlots(branchId: string, date: string) {
  const base = Date.parse(`${date}T00:00:00Z`) - PK_OFFSET;
  const data = (["OUTBOUND", "RETURN"] as const).flatMap((direction) =>
    SLOT_START_HOURS.map((h) => ({ branchId, direction, startsAt: new Date(base + h * HOUR), endsAt: new Date(base + (h + 2) * HOUR), capacity: SLOT_CAPACITY })),
  );
  await prisma.deliverySlot.createMany({ data, skipDuplicates: true });
}

export async function listSlots(branchId: string, direction: "OUTBOUND" | "RETURN", date: string) {
  await ensureSlots(branchId, date);
  const base = Date.parse(`${date}T00:00:00Z`) - PK_OFFSET;
  const [rows, hours] = await Promise.all([
    prisma.deliverySlot.findMany({
      where: { branchId, direction, startsAt: { gte: new Date(base), lt: new Date(base + 24 * HOUR) } },
      orderBy: { startsAt: "asc" },
    }),
    branchHours(branchId),
  ]);
  // Only windows the branch is open for, start to end.
  return rows
    .filter((s) => isOpenAt(hours.openingHours, hours.closed, s.startsAt) && isOpenAt(hours.openingHours, hours.closed, s.endsAt))
    .map((s) => ({ id: s.id, startsAt: s.startsAt, endsAt: s.endsAt, remaining: s.capacity - s.reserved }));
}

/** Weekly hours plus closed days for a branch. */
export async function branchHours(branchId: string, db: Tx = prisma) {
  const b = await db.branch.findUniqueOrThrow({ where: { id: branchId }, select: { openingHours: true, closures: { select: { date: true } } } });
  const parsed = openingHoursSchema.safeParse(b.openingHours);
  return { openingHours: parsed.success ? parsed.data : {}, closed: b.closures.map((c) => c.date) };
}

const hoursText = (h: OpeningHours) =>
  Object.keys(h).length ? WEEKDAYS.map((d) => `${d} ${h[d] ? `${h[d]!.open}–${h[d]!.close}` : "closed"}`).join(", ") : "";

// ======================= Pricing =======================

type Selection = { items: { listingId: string; quantity: number }[]; packageId: string | null };
type Fulfillment = Pick<QuoteRequest, "start" | "end" | "outbound" | "returnMethod" | "outboundSlotId" | "returnSlotId"> & { address?: Address };

/** Turns a package + chosen extras into item lines, checking the package is live. */
async function resolveSelection(input: QuoteRequest): Promise<Selection> {
  if (input.items) return { items: input.items, packageId: null };
  const p = publicPackage(await prisma.package.findUnique({ where: { id: input.packageId! }, include: PUBLIC_INCLUDE }));
  if (!p) throw new AppError("NOT_FOUND", "This kit is not available");
  const bad = input.extras.filter((id) => !p.items.some((i) => i.optional && i.listingId === id));
  if (bad.length) throw new AppError("VALIDATION_FAILED", "Unknown extra", { extras: ["Choose extras from this kit"] });
  const items = p.items.filter((i) => !i.optional || input.extras.includes(i.listingId)).map((i) => ({ listingId: i.listingId, quantity: i.quantity }));
  return { items, packageId: p.id };
}

/** Prices a selection for a window and fulfillment. Same code for quotes and the re-check at booking time. */
async function price(sel: Selection, f: Fulfillment, now: Date) {
  if (f.start.getTime() < now.getTime() + BOOKING_RULES.leadMinutes * MIN) {
    throw new AppError("VALIDATION_FAILED", "Choose a later start time", { start: ["Start at least 1 hour from now"] });
  }
  const listings = await prisma.listing.findMany({
    where: { id: { in: sel.items.map((i) => i.listingId) } },
    include: { ...CARD_INCLUDE, branch: true, _count: { select: { units: { where: { status: "READY" } } } } },
  });
  if (listings.length !== sel.items.length) throw new AppError("NOT_FOUND", "Some items no longer exist");
  // U19: a suspended supplier takes no new reservations; existing bookings keep working.
  if (listings.some((l) => l.organization.suspendedAt)) throw new AppError("CONFLICT", "This owner isn't taking new bookings right now");
  const gone = listings.filter((l) => !isVisible(l));
  if (gone.length) throw new AppError("CONFLICT", "Some items are no longer available", undefined, { unavailable: gone.map((l) => l.id) });
  const branchId = listings[0]!.branchId;
  if (listings.some((l) => l.branchId !== branchId)) throw new AppError("VALIDATION_FAILED", "Items must come from one branch", { items: ["Choose items from the same owner branch"] });
  const branch = listings[0]!.branch;

  // The branch must be open when the renter collects or brings items back themselves.
  const hours = await branchHours(branchId);
  if (f.outbound === "PICKUP" && !isOpenAt(hours.openingHours, hours.closed, f.start)) {
    throw new AppError("VALIDATION_FAILED", "This branch is closed at that start time", { start: [`Choose a time when the branch is open. ${hoursText(hours.openingHours)}`.trim()] });
  }
  if (f.returnMethod === "SELF_RETURN" && !isOpenAt(hours.openingHours, hours.closed, f.end)) {
    throw new AppError("VALIDATION_FAILED", "This branch is closed at that return time", { end: [`Choose a time when the branch is open. ${hoursText(hours.openingHours)}`.trim()] });
  }

  let discountBps = 0;
  if (sel.packageId) {
    const pkg = await prisma.package.findUnique({ where: { id: sel.packageId } });
    if (!pkg || pkg.status !== "PUBLISHED" || pkg.branchId !== branchId) throw new AppError("NOT_FOUND", "This kit is not available");
    discountBps = pkg.discountBps;
  }

  const minutes = Math.round((f.end.getTime() - f.start.getTime()) / MIN);
  const lines = sel.items.map((i) => {
    const l = listings.find((x) => x.id === i.listingId)!;
    if (i.quantity > l._count.units) {
      throw new AppError("VALIDATION_FAILED", `Only ${l._count.units} of “${l.titleEn}” in stock`, { items: [`Choose at most ${l._count.units} of “${l.titleEn}”`] });
    }
    const q = quoteItem(l, minutes, i.quantity);
    if (!q) throw new AppError("VALIDATION_FAILED", `“${l.titleEn}” has no rate for this duration`, { end: ["Choose another duration"] });
    return { listing: l, quantity: i.quantity, q };
  });

  if (f.outbound === "PICKUP" && lines.some((x) => !x.listing.selfPickup)) throw new AppError("VALIDATION_FAILED", "Pickup isn't offered for every item", { outbound: ["Choose delivery"] });
  const needsVan = f.outbound === "DELIVERY" || f.returnMethod === "COLLECTION";
  if (needsVan && lines.some((x) => !x.listing.delivery)) throw new AppError("VALIDATION_FAILED", "Delivery isn't offered for every item", { outbound: ["Choose pickup and self-return"] });
  const vanFee = Math.max(0, ...lines.map((x) => x.listing.deliveryFee));

  // U09: the address must be inside the branch's service area; pickup stays possible.
  if (needsVan) {
    const a = f.address!;
    const d = distanceM({ lat: branch.latitude, lng: branch.longitude }, { lat: a.latitude, lng: a.longitude });
    if (d > branch.serviceRadiusM) {
      throw new AppError(
        "VALIDATION_FAILED",
        "This address is outside the supplier's delivery area",
        { address: [`Delivery reaches ${Math.round(branch.serviceRadiusM / 1000)} km from the branch. Choose pickup or another address.`] },
        { pickupAvailable: lines.every((x) => x.listing.selfPickup), serviceRadiusKm: Math.round(branch.serviceRadiusM / 1000) },
      );
    }
  }

  const slot = async (id: string | undefined, direction: "OUTBOUND" | "RETURN") => {
    if (!id) return null;
    const s = await prisma.deliverySlot.findUnique({ where: { id } });
    const field = direction === "OUTBOUND" ? "outboundSlotId" : "returnSlotId";
    if (!s || s.branchId !== branchId || s.direction !== direction) throw new AppError("VALIDATION_FAILED", "Unknown time slot", { [field]: ["Choose a time from the list"] });
    const fits = direction === "OUTBOUND"
      ? s.startsAt <= f.start && f.start.getTime() - s.startsAt.getTime() <= SLOT_REACH
      : s.startsAt >= f.end && s.startsAt.getTime() - f.end.getTime() <= SLOT_REACH;
    if (!fits) throw new AppError("VALIDATION_FAILED", "That time slot doesn't match your rental times", { [field]: [direction === "OUTBOUND" ? "Choose a delivery time before the start" : "Choose a collection time after the end"] });
    if (!isOpenAt(hours.openingHours, hours.closed, s.startsAt) || !isOpenAt(hours.openingHours, hours.closed, s.endsAt)) {
      throw new AppError("VALIDATION_FAILED", "The branch is closed for that van time", { [field]: ["Choose another time"] });
    }
    if (s.reserved >= s.capacity) throw new AppError("CONFLICT", "That time slot is full", { [field]: ["Choose another time"] });
    return s;
  };
  const outboundSlot = f.outbound === "DELIVERY" ? await slot(f.outboundSlotId, "OUTBOUND") : null;
  const returnSlot = f.returnMethod === "COLLECTION" ? await slot(f.returnSlotId, "RETURN") : null;

  const rent = lines.reduce((s, x) => s + x.q.rent, 0);
  const discount = applyBps(rent, discountBps);
  const deliveryFee = f.outbound === "DELIVERY" ? vanFee : 0;
  const collectionFee = f.returnMethod === "COLLECTION" ? vanFee : 0;
  const deposit = lines.reduce((s, x) => s + x.listing.deposit * x.quantity, 0);
  const total = rent - discount + deliveryFee + collectionFee;
  return {
    branch, organizationId: listings[0]!.organizationId, ownerName: listings[0]!.organization.name,
    lines, discountBps, rent, discount, deliveryFee, collectionFee, deposit, total, totalDue: total + deposit,
    outboundSlot, returnSlot,
  };
}

export async function createQuote(input: QuoteRequest, renterId: string, now = new Date()) {
  const sel = await resolveSelection(input);
  const p = await price(sel, input, now);
  const policy = await activePolicy();
  const q = await prisma.quote.create({
    data: {
      renterId, organizationId: p.organizationId, branchId: p.branch.id, packageId: sel.packageId,
      startAt: input.start, endAt: input.end, outbound: input.outbound, returnMethod: input.returnMethod,
      outboundSlotId: p.outboundSlot?.id ?? null, returnSlotId: p.returnSlot?.id ?? null,
      addressEnc: input.address ? encryptJson(input.address) : null,
      discountBps: p.discountBps, rent: p.rent, discount: p.discount, deliveryFee: p.deliveryFee, collectionFee: p.collectionFee,
      deposit: p.deposit, total: p.total, totalDue: p.totalDue, policyVersion: policy.version,
      expiresAt: new Date(now.getTime() + BOOKING_RULES.quoteTtlMinutes * MIN),
      lines: {
        create: p.lines.map((x) => ({
          listingId: x.listing.id, title: x.listing.titleEn, quantity: x.quantity, method: x.q.method,
          days: x.q.days, hours: x.q.hours, unitRent: x.q.perUnit, rent: x.q.rent, deposit: x.listing.deposit * x.quantity,
        })),
      },
    },
    include: { lines: true },
  });
  return quoteView(q, p.branch, p.ownerName, policy);
}

export function quoteView(
  q: Prisma.QuoteGetPayload<{ include: { lines: true } }>,
  branch: { city: string; area: string },
  ownerName: string,
  policy: { version: string; title: string; body: string },
): QuoteView {
  return {
    id: q.id, expiresAt: q.expiresAt.toISOString(), start: q.startAt.toISOString(), end: q.endAt.toISOString(),
    outbound: q.outbound, returnMethod: q.returnMethod, branch: { city: branch.city, area: branch.area, ownerName },
    lines: q.lines.map((l) => ({ listingId: l.listingId, title: l.title, quantity: l.quantity, method: l.method, days: l.days, hours: l.hours, rent: l.rent, deposit: l.deposit })),
    rent: q.rent, discount: q.discount, deliveryFee: q.deliveryFee, collectionFee: q.collectionFee, deposit: q.deposit, total: q.total, totalDue: q.totalDue,
    policy: { version: policy.version, title: policy.title, body: policy.body },
  };
}

// ======================= Holds =======================

const REF_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const newReference = () => `RS-${Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => REF_ALPHABET[b % REF_ALPHABET.length]).join("")}`;

/** The unit is busy from delivery (or start) until collection (or end), plus buffers. */
function effectiveWindow(b: { startAt: Date; endAt: Date }, out: { startsAt: Date } | null, ret: { endsAt: Date } | null) {
  return {
    start: out && out.startsAt < b.startAt ? out.startsAt : b.startAt,
    end: ret && ret.endsAt > b.endAt ? ret.endsAt : b.endAt,
  };
}

const requote = (message: string) => new AppError("CONFLICT", message, undefined, { requote: true });

/** POST /bookings: re-prices the quote, then holds every unit and slot in one transaction (or nothing). */
export async function createBooking(quoteId: string, renterId: string, policyVersion: string, now = new Date()) {
  const quote = await prisma.quote.findUnique({ where: { id: quoteId }, include: { lines: true, booking: { select: { id: true } }, outboundSlot: true, returnSlot: true } });
  if (!quote || quote.renterId !== renterId) throw new AppError("NOT_FOUND", "Quote not found");
  if (quote.booking) throw new AppError("CONFLICT", "This quote was already used", undefined, { bookingId: quote.booking.id });
  if (quote.expiresAt <= now) throw requote("This price has expired. Get a new quote.");
  const policy = await activePolicy();
  if (policyVersion !== quote.policyVersion || policy.version !== quote.policyVersion) throw requote("The rental policy changed. Please review it again.");

  // Revalidate the quote against current listings, rates, stock rules and the delivery zone.
  const address = decryptJson<Address>(quote.addressEnc);
  const fresh = await price(
    { items: quote.lines.map((l) => ({ listingId: l.listingId, quantity: l.quantity })), packageId: quote.packageId },
    { start: quote.startAt, end: quote.endAt, outbound: quote.outbound, returnMethod: quote.returnMethod, outboundSlotId: quote.outboundSlotId ?? undefined, returnSlotId: quote.returnSlotId ?? undefined, address: address ?? undefined },
    now,
  );
  const changed = fresh.rent !== quote.rent || fresh.discount !== quote.discount || fresh.deliveryFee !== quote.deliveryFee
    || fresh.collectionFee !== quote.collectionFee || fresh.deposit !== quote.deposit;
  if (changed) throw requote("Prices changed since your quote. Please review the new total.");

  const win = effectiveWindow(quote, quote.outboundSlot, quote.returnSlot);
  const listingsById = new Map(fresh.lines.map((x) => [x.listing.id, x.listing]));

  try {
    return await prisma.$transaction(async (tx) => {
      await expireStaleHolds(tx, now);

      const candidates = await tx.unit.findMany({
        where: { listingId: { in: [...listingsById.keys()] }, status: "READY" },
        select: { id: true, listingId: true },
        orderBy: { id: "asc" },
      });
      // Lock every candidate unit in a stable order, so concurrent checkouts queue instead of deadlocking.
      if (candidates.length) {
        await tx.$queryRaw`SELECT id FROM units WHERE id IN (${Prisma.join(candidates.map((c) => Prisma.sql`${c.id}::uuid`))}) ORDER BY id FOR UPDATE`;
      }
      const busy = await loadBusyTx(tx, candidates.map((c) => c.id), new Date(win.start.getTime() - 30 * 86_400_000), new Date(win.end.getTime() + 31 * 86_400_000));

      const picks = quote.lines.map((line) => {
        const l = listingsById.get(line.listingId)!;
        const w = occupiedWindow(l, win.start, win.end);
        const units = candidates.filter((c) => c.listingId === line.listingId).map((c) => c.id);
        const free = freeUnits(units, busy, w.from, w.until);
        return { line, l, w, units, free, chosen: free.slice(0, line.quantity) };
      });
      const short = picks.filter((p) => p.chosen.length < p.line.quantity);
      if (short.length) {
        // U04: name what's short and offer the next time everything fits.
        const next = nextCommonSlot(
          picks.map((p) => ({ id: p.l.id, quantity: p.line.quantity, unitIds: p.units, prepBufferMinutes: p.l.prepBufferMinutes, turnaroundMinutes: p.l.turnaroundMinutes })),
          busy, win.start, win.end.getTime() - win.start.getTime(),
        );
        throw new AppError("CONFLICT", "Not enough units are free at that time", undefined, {
          unavailable: short.map((p) => ({ listingId: p.l.id, title: p.l.titleEn, needed: p.line.quantity, free: p.free.length })),
          alternative: next ? { start: next.toISOString(), end: new Date(next.getTime() + (quote.endAt.getTime() - quote.startAt.getTime())).toISOString() } : null,
        });
      }

      const commissions = await lineCommissions(tx, quote.lines, quote.rent, quote.discount);
      const booking = await tx.booking.create({
        data: {
          reference: newReference(), quoteId: quote.id, renterId, organizationId: quote.organizationId, branchId: quote.branchId,
          status: "HELD", startAt: quote.startAt, endAt: quote.endAt, holdExpiresAt: new Date(now.getTime() + BOOKING_RULES.holdMinutes * MIN),
          outbound: quote.outbound, returnMethod: quote.returnMethod, outboundSlotId: quote.outboundSlotId, returnSlotId: quote.returnSlotId,
          addressEnc: quote.addressEnc, rent: quote.rent, discount: quote.discount, deliveryFee: quote.deliveryFee, collectionFee: quote.collectionFee,
          deposit: quote.deposit, total: quote.total, totalDue: quote.totalDue, policyVersion: quote.policyVersion, policyAcceptedAt: now,
          lines: { create: quote.lines.map((l, i) => ({ listingId: l.listingId, title: l.title, quantity: l.quantity, method: l.method, rent: l.rent, deposit: l.deposit, ...commissions[i]! })) },
        },
        include: { lines: true },
      });
      for (const p of picks) {
        const bl = booking.lines.find((x) => x.listingId === p.l.id)!;
        for (const unitId of p.chosen) {
          await tx.allocation.create({
            data: { organizationId: quote.organizationId, unitId, state: "HELD", occupiedFrom: p.w.from, occupiedUntil: p.w.until, bookingId: booking.id, bookingLineId: bl.id, createdById: renterId },
          });
        }
      }
      // Delivery capacity is taken atomically; a full slot rolls back the whole booking (U05).
      for (const slotId of [quote.outboundSlotId, quote.returnSlotId].filter((x): x is string => !!x)) {
        const n = await tx.$executeRaw`UPDATE delivery_slots SET reserved = reserved + 1 WHERE id = ${slotId}::uuid AND reserved < capacity`;
        if (!n) throw new AppError("CONFLICT", "That delivery time just filled up. Choose another time.", undefined, { requote: true });
      }
      await tx.bookingEvent.create({ data: { bookingId: booking.id, type: "held", actorId: renterId, data: { holdExpiresAt: booking.holdExpiresAt.toISOString() } } });
      return booking;
    }, { timeout: 20_000 });
  } catch (e) {
    if (isOverlapError(e)) throw new AppError("CONFLICT", "Someone just reserved that time. Please choose another time.");
    throw e;
  }
}

async function loadBusyTx(tx: Tx, unitIds: string[], from: Date, until: Date): Promise<Busy[]> {
  if (!unitIds.length) return [];
  const rows = await tx.allocation.findMany({
    where: { unitId: { in: unitIds }, state: { in: [...ACTIVE_STATES] }, occupiedFrom: { lt: until }, occupiedUntil: { gt: from } },
    select: { unitId: true, occupiedFrom: true, occupiedUntil: true },
  });
  return rows.map((r) => ({ unitId: r.unitId, from: r.occupiedFrom, until: r.occupiedUntil }));
}

/** Frees units and delivery capacity held or reserved by a booking. */
async function releaseCapacity(tx: Tx, b: Pick<Booking, "id" | "outboundSlotId" | "returnSlotId">) {
  await tx.allocation.updateMany({ where: { bookingId: b.id, state: { in: ["HELD", "RESERVED"] } }, data: { state: "RELEASED", version: { increment: 1 } } });
  for (const slotId of [b.outboundSlotId, b.returnSlotId].filter((x): x is string => !!x)) {
    await tx.$executeRaw`UPDATE delivery_slots SET reserved = reserved - 1 WHERE id = ${slotId}::uuid AND reserved > 0`;
  }
}

/** HELD past its expiry → EXPIRED: release capacity and void pending payments. */
async function expireBooking(tx: Tx, b: Pick<Booking, "id" | "outboundSlotId" | "returnSlotId">, now: Date) {
  const n = await tx.booking.updateMany({ where: { id: b.id, status: "HELD", holdExpiresAt: { lte: now } }, data: { status: "EXPIRED", version: { increment: 1 } } });
  if (!n.count) return false;
  await releaseCapacity(tx, b);
  await tx.payment.updateMany({ where: { bookingId: b.id, status: "PENDING" }, data: { status: "VOIDED" } });
  await tx.bookingEvent.create({ data: { bookingId: b.id, type: "expired" } });
  return true;
}

export async function expireStaleHolds(tx: Tx, now = new Date()) {
  const stale = await tx.booking.findMany({
    where: { status: "HELD", holdExpiresAt: { lte: now } },
    select: { id: true, outboundSlotId: true, returnSlotId: true },
    take: 200,
  });
  let n = 0;
  for (const b of stale) if (await expireBooking(tx, b, now)) n++;
  return n;
}

// ======================= Payment =======================

export async function startPayment(bookingId: string, renterId: string, now = new Date()) {
  const b = await prisma.booking.findUnique({ where: { id: bookingId }, include: { payments: true } });
  if (!b || b.renterId !== renterId) throw new AppError("NOT_FOUND", "Not found");
  if (b.status === "HELD" && b.holdExpiresAt <= now) {
    await prisma.$transaction((tx) => expireBooking(tx, b, now));
    throw new AppError("CONFLICT", "Your hold expired. Please start again.", undefined, { status: "EXPIRED" });
  }
  if (b.status !== "HELD") throw new AppError("CONFLICT", "This booking can't be paid now", undefined, { status: b.status });

  // Reuse an open session instead of creating a second charge.
  const open = b.payments.find((p) => !p.extensionId && (p.status === "PENDING" || p.status === "FAILED"));
  const sessionId = open?.sessionId ?? provider.newSessionId();
  if (!open) {
    await prisma.payment.createMany({
      data: [
        { bookingId: b.id, purpose: "RENTAL" as const, amount: b.total, provider: provider.PROVIDER, sessionId },
        { bookingId: b.id, purpose: "DEPOSIT" as const, amount: b.deposit, provider: provider.PROVIDER, sessionId },
      ].filter((p) => p.amount > 0),
    });
    await prisma.bookingEvent.create({ data: { bookingId: b.id, type: "payment_started", actorId: renterId, data: { sessionId } } });
  } else if (open.status === "FAILED") {
    await prisma.payment.updateMany({ where: { sessionId, status: "FAILED" }, data: { status: "PENDING" } });
  }
  return { sessionId, checkoutUrl: provider.checkoutUrl(sessionId), amount: b.totalDue, currency: b.currency, holdExpiresAt: b.holdExpiresAt.toISOString() };
}

/**
 * Applies one signed provider event. Stores it first (unique id) so repeats change nothing (U08).
 * A success after the hold expired never revives the booking: the money is refunded once (U07).
 */
export async function applyProviderEvent(ev: provider.ProviderEventBody, now = new Date()) {
  let refundIds: string[] = [];
  let result: string;
  try {
    result = await prisma.$transaction(async (tx) => {
      await tx.providerEvent.create({ data: { provider: provider.PROVIDER, providerEventId: ev.id, type: ev.type, payload: ev as unknown as Prisma.InputJsonValue } });
      const payments = await tx.payment.findMany({ where: { sessionId: ev.data.sessionId, provider: provider.PROVIDER } });
      const finish = async (r: string) => {
        await tx.providerEvent.update({ where: { provider_providerEventId: { provider: provider.PROVIDER, providerEventId: ev.id } }, data: { result: r } });
        return r;
      };
      if (!payments.length) return finish("ignored: unknown session");
      const bookingId = payments[0]!.bookingId;
      await tx.$queryRaw`SELECT id FROM bookings WHERE id = ${bookingId}::uuid FOR UPDATE`;
      const b = await tx.booking.findUniqueOrThrow({ where: { id: bookingId } });
      const expected = payments.reduce((s, p) => s + p.amount, 0);
      const mismatch =
        ev.data.merchant !== provider.MERCHANT_ID ? "merchant" :
        ev.data.currency !== b.currency ? "currency" :
        ev.data.reference !== b.reference ? "reference" :
        ev.data.amount !== expected ? "amount" : null;
      if (mismatch) {
        await audit({ action: "payment.event_rejected", targetType: "booking", targetId: b.id, reason: `${mismatch} mismatch`, change: { eventId: ev.id } }, tx);
        return finish(`rejected: ${mismatch} mismatch`);
      }

      if (ev.type === "checkout.failed") {
        await tx.payment.updateMany({ where: { sessionId: ev.data.sessionId, status: "PENDING" }, data: { status: "FAILED" } });
        await tx.bookingEvent.create({ data: { bookingId: b.id, type: "payment_failed" } });
        return finish("applied: failed");
      }

      if (payments.every((p) => p.status === "SUCCEEDED")) return finish("ignored: already succeeded");
      if (payments[0]!.extensionId) return finish(await applyExtensionPayment(tx, ev.data.sessionId, payments[0]!.extensionId, expected, now, refundIds));
      await tx.payment.updateMany({ where: { sessionId: ev.data.sessionId }, data: { status: "SUCCEEDED" } });
      if (b.status === "HELD" && b.holdExpiresAt <= now) await expireBooking(tx, b, now);
      const current = await tx.booking.findUniqueOrThrow({ where: { id: b.id } });

      if (current.status === "HELD") {
        await post(tx, `payment:${ev.data.sessionId}`, `Payment for ${b.reference}`, [
          { account: ACCOUNTS.providerClearing, direction: "DEBIT", amount: b.totalDue },
          { account: ACCOUNTS.ownerPayable(b.organizationId), direction: "CREDIT", amount: b.total },
          { account: ACCOUNTS.depositsHeld(b.id), direction: "CREDIT", amount: b.deposit },
        ], b.id);
        await confirm(tx, current, "ONLINE", now);
        return finish("applied: confirmed");
      }

      // Late success: the booking is EXPIRED or CANCELLED. Refund everything, once.
      await post(tx, `payment:${ev.data.sessionId}`, `Late payment for ${b.reference}`, [
        { account: ACCOUNTS.providerClearing, direction: "DEBIT", amount: expected },
        { account: ACCOUNTS.refundsDue(b.id), direction: "CREDIT", amount: expected },
      ], b.id);
      for (const p of payments) {
        const r = await tx.refund.upsert({
          where: { idempotencyKey: `late:${p.id}` },
          update: {},
          create: { bookingId: b.id, paymentId: p.id, amount: p.amount, reason: "late_payment", idempotencyKey: `late:${p.id}` },
        });
        refundIds.push(r.id);
      }
      await tx.bookingEvent.create({ data: { bookingId: b.id, type: "late_payment_refund", data: { status: current.status } } });
      await notifyRenter(tx, b.renterId, `late-payment:${b.id}`, `Payment for ${b.reference} is being refunded`, `Your payment arrived after the hold on ${b.reference} expired, so nothing was reserved. The full amount is being refunded.`);
      return finish("applied: late payment refunded");
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return { duplicate: true, result: "duplicate" };
    throw e;
  }
  for (const id of refundIds) await processRefund(id).catch((err) => logger.error({ err, id }, "refund attempt failed"));
  refundIds = [];
  return { duplicate: false, result };
}

/** HELD → CONFIRMED: reserves the units, issues the invoice and queues the email that carries it. */
async function confirm(tx: Tx, b: Booking, method: "ONLINE" | "ON_PICKUP", now: Date) {
  await tx.booking.update({ where: { id: b.id }, data: { status: "CONFIRMED", paymentMethod: method, confirmedAt: now, version: { increment: 1 } } });
  await tx.allocation.updateMany({ where: { bookingId: b.id, state: "HELD" }, data: { state: "RESERVED", version: { increment: 1 } } });
  await tx.bookingEvent.create({ data: { bookingId: b.id, type: "confirmed", data: { paymentMethod: method } } });
  await createTasks(tx, b);
  const invoice = await issueInvoice(tx, b.id, now);
  const money = method === "ON_PICKUP"
    ? `Please have ${rupees(b.totalDue)} in cash ready when you ${b.outbound === "DELIVERY" ? "receive" : "collect"} the items. This includes your refundable deposit of ${rupees(b.deposit)}.`
    : `We received ${rupees(b.totalDue)}. This includes your refundable deposit of ${rupees(b.deposit)}.`;
  await notifyRenter(tx, b.renterId, `booking-confirmed:${b.id}`, `Booking ${b.reference} is confirmed`,
    `Your rental ${b.reference} is confirmed.\n\nStarts: ${pkDateTime(b.startAt)}\nReturn by: ${pkDateTime(b.endAt)}\n\n${money}\n\nYour invoice ${invoice.number} is attached. Pickup details are on your booking page: ${env.USERAPP_ORIGIN}/bookings/${b.id}`,
    invoice.id);
}

/**
 * The renter chooses to pay in cash at pickup: the booking is confirmed now and the amount stays due.
 * The supplier records the cash at handover (see custody.ts); nothing is posted to the ledger before that.
 */
export async function confirmPayOnPickup(bookingId: string, renterId: string, now = new Date()) {
  const expired = await prisma.$transaction(async (tx) => {
    // One renter at a time, so two bookings can't both slip under the limit.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`pay-on-pickup:${renterId}`}))`;
    await tx.$queryRaw`SELECT id FROM bookings WHERE id = ${bookingId}::uuid FOR UPDATE`;
    const b = await tx.booking.findUnique({ where: { id: bookingId } });
    if (!b || b.renterId !== renterId) throw new AppError("NOT_FOUND", "Not found");
    if (b.status === "HELD" && b.holdExpiresAt <= now) return expireBooking(tx, b, now);
    if (b.status !== "HELD") throw new AppError("CONFLICT", "This booking can't be paid now", undefined, { status: b.status });
    // Cash only (no online payments yet): the cash changes hands at pickup or on delivery, recorded at handover.
    const waiting = await tx.booking.count({ where: { renterId, paymentMethod: "ON_PICKUP", status: { in: ["CONFIRMED", "READY"] } } });
    if (waiting >= BOOKING_RULES.maxUnpaidPickups) {
      throw new AppError("CONFLICT", `You already have ${waiting} bookings waiting to be paid in cash. Please collect or cancel one of them first.`);
    }
    // An online payment that was started but not finished is dropped. If it still succeeds later, it is refunded in full.
    await tx.payment.updateMany({ where: { bookingId: b.id, status: { in: ["PENDING", "FAILED"] } }, data: { status: "VOIDED" } });
    const sessionId = `cash_${crypto.randomUUID().replace(/-/g, "")}`;
    await tx.payment.createMany({
      data: [
        { bookingId: b.id, purpose: "RENTAL" as const, amount: b.total, provider: provider.CASH, sessionId },
        { bookingId: b.id, purpose: "DEPOSIT" as const, amount: b.deposit, provider: provider.CASH, sessionId },
      ].filter((p) => p.amount > 0),
    });
    await confirm(tx, b, "ON_PICKUP", now);
    return false;
  });
  if (expired) throw new AppError("CONFLICT", "Your hold expired. Please start again.", undefined, { status: "EXPIRED" });
}

/** `invoiceId` attaches that invoice as a PDF when the worker sends the email. */
export async function notifyRenter(tx: Tx, userId: string, dedupeKey: string, subject: string, text: string, invoiceId?: string) {
  const u = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true } });
  await tx.outbox.upsert({ where: { dedupeKey }, update: {}, create: { topic: "email", dedupeKey, payload: { to: u.email, subject, text, ...(invoiceId ? { invoiceId } : {}) } } });
}

// ======================= Cancellation =======================

const CANCELLABLE = { RENTER: ["HELD", "CONFIRMED", "READY"], OWNER: ["CONFIRMED", "READY"] } as const;

/** Exact refund the cancellation would trigger (demo policy: full refund before pickup). */
export async function cancelPreview(b: Booking & { payments: Payment[]; refunds: Refund[] }, role: "RENTER" | "OWNER") {
  const allowed = (CANCELLABLE[role] as readonly string[]).includes(b.status);
  const refunds = b.payments
    .filter((p) => p.status === "SUCCEEDED")
    .map((p) => {
      const already = b.refunds.filter((r) => r.paymentId === p.id && r.status !== "FAILED").reduce((s, r) => s + r.amount, 0);
      return { paymentId: p.id, purpose: p.purpose, amount: p.amount - already };
    })
    .filter((r) => r.amount > 0);
  return {
    allowed,
    reason: allowed ? null : b.status === "ACTIVE" ? "The rental has started. Use the return process instead." : `A ${b.status.toLowerCase()} booking can't be cancelled.`,
    refunds: refunds.map(({ purpose, amount }) => ({ purpose, amount })),
    refundTotal: refunds.reduce((s, r) => s + r.amount, 0),
    policyVersion: b.policyVersion,
    _refundRows: refunds,
  };
}

export async function cancelBooking(bookingId: string, actorId: string, role: "RENTER" | "OWNER", reason: string | undefined, now = new Date()) {
  const refundIds: string[] = [];
  const booking = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM bookings WHERE id = ${bookingId}::uuid FOR UPDATE`;
    const b = await tx.booking.findUniqueOrThrow({ where: { id: bookingId }, include: { payments: true, refunds: true } });
    if (b.status === "HELD" && b.holdExpiresAt <= now) {
      await expireBooking(tx, b, now);
      throw new AppError("CONFLICT", "This hold already expired", undefined, { status: "EXPIRED" });
    }
    const preview = await cancelPreview(b, role);
    if (!preview.allowed) throw new AppError("CONFLICT", preview.reason!);
    await tx.booking.update({
      where: { id: b.id },
      data: { status: "CANCELLED", cancelledAt: now, cancelledById: actorId, cancelledByRole: role, cancelReason: reason ?? null, version: { increment: 1 } },
    });
    await releaseCapacity(tx, b);
    await tx.payment.updateMany({ where: { bookingId: b.id, status: { in: ["PENDING", "FAILED"] } }, data: { status: "VOIDED" } });
    await tx.extension.updateMany({ where: { bookingId: b.id, status: "HELD" }, data: { status: "CANCELLED" } });
    for (const r of preview._refundRows) {
      const row = await tx.refund.create({ data: { bookingId: b.id, paymentId: r.paymentId, amount: r.amount, reason: "cancellation", idempotencyKey: `cancel:${r.paymentId}` } });
      refundIds.push(row.id);
    }
    await tx.bookingEvent.create({ data: { bookingId: b.id, type: "cancelled", actorId, data: { by: role, reason: reason ?? null, refundTotal: preview.refundTotal } } });
    await notifyRenter(tx, b.renterId, `booking-cancelled:${b.id}`, `Booking ${b.reference} was cancelled`,
      `${role === "OWNER" ? "The owner cancelled" : "You cancelled"} ${b.reference}. Refund: Rs ${(preview.refundTotal / 100).toLocaleString("en-PK")}.`);
    return b;
  });
  // Provider calls happen after the transaction commits.
  for (const id of refundIds) await processRefund(id).catch((err) => logger.error({ err, id }, "refund attempt failed"));
  return booking;
}

// ======================= Refunds =======================

export const REFUND_MAX_ATTEMPTS = 5;
const backoffMs = (attempt: number) => Math.min(3600, 30 * 2 ** (attempt - 1)) * 1000;

/** One attempt: claim the row, call the provider, record the outcome. Safe to call concurrently. */
export async function processRefund(id: string, now = new Date()) {
  const claimed = await prisma.$queryRaw<{ attempts: number }[]>`
    UPDATE refunds SET attempts = attempts + 1, next_attempt_at = ${new Date(now.getTime() + 60_000)}, updated_at = now()
    WHERE id = ${id}::uuid AND status = 'PENDING' AND next_attempt_at <= ${now}
      -- Cash goes back from the supplier's hand, never through the provider (see returnCashDeposit).
      AND payment_id IN (SELECT id FROM payments WHERE provider <> ${provider.CASH})
    RETURNING attempts`;
  if (!claimed.length) return null;
  const attempt = claimed[0]!.attempts;
  const r = await prisma.refund.findUniqueOrThrow({ where: { id }, include: { payment: true, booking: true } });

  try {
    const { providerRef } = await provider.refund(r.idempotencyKey, r.amount);
    await prisma.$transaction(async (tx) => {
      await tx.refund.update({ where: { id }, data: { status: "SUCCEEDED", providerRef, lastError: null } });
      const from =
        r.reason === "late_payment" ? ACCOUNTS.refundsDue(r.bookingId)
        : r.payment.purpose === "DEPOSIT" ? ACCOUNTS.depositsHeld(r.bookingId)
        : ACCOUNTS.ownerPayable(r.booking.organizationId);
      await post(tx, `refund:${id}`, `Refund for ${r.booking.reference}`, [
        { account: from, direction: "DEBIT", amount: r.amount },
        { account: ACCOUNTS.providerClearing, direction: "CREDIT", amount: r.amount },
      ], r.bookingId);
      await tx.bookingEvent.create({ data: { bookingId: r.bookingId, type: "refund_succeeded", data: { amount: r.amount, purpose: r.payment.purpose } } });
      await maybeComplete(tx, r.bookingId);
    });
    return "SUCCEEDED" as const;
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    const final = attempt >= REFUND_MAX_ATTEMPTS;
    await prisma.$transaction(async (tx) => {
      await tx.refund.update({
        where: { id },
        data: { lastError: message.slice(0, 300), status: final ? "FAILED" : "PENDING", nextAttemptAt: new Date(now.getTime() + backoffMs(attempt)) },
      });
      if (final) {
        // Persistent failure: hand to finance, once.
        await audit({ action: "refund.failed", targetType: "refund", targetId: id, reason: message.slice(0, 200) }, tx);
        await tx.outbox.upsert({ where: { dedupeKey: `finance-alert:refund:${id}` }, update: {}, create: { topic: "finance.alert", dedupeKey: `finance-alert:refund:${id}`, payload: { refundId: id, bookingId: r.bookingId, amount: r.amount } } });
        await tx.bookingEvent.create({ data: { bookingId: r.bookingId, type: "refund_failed", data: { amount: r.amount } } });
      }
    });
    return final ? ("FAILED" as const) : ("PENDING" as const);
  }
}

export async function processDueRefunds(now = new Date(), limit = 20) {
  const due = await prisma.refund.findMany({ where: { status: "PENDING", nextAttemptAt: { lte: now }, payment: { provider: { not: provider.CASH } } }, select: { id: true }, orderBy: { nextAttemptAt: "asc" }, take: limit });
  for (const r of due) await processRefund(r.id, now).catch((err) => logger.error({ err, id: r.id }, "refund attempt failed"));
  return due.length;
}

/** Finance retry: same idempotency key, so the provider can never pay out twice. */
export async function retryRefund(id: string, actorId: string) {
  const r = await prisma.refund.findUnique({ where: { id }, include: { payment: true } });
  if (!r) throw new AppError("NOT_FOUND", "Not found");
  if (r.payment.provider === provider.CASH) throw new AppError("CONFLICT", "The owner returns this deposit in cash");
  if (r.status === "SUCCEEDED") throw new AppError("CONFLICT", "This refund already succeeded");
  await prisma.refund.update({ where: { id }, data: { status: "PENDING", attempts: 0, nextAttemptAt: new Date() } });
  await audit({ actorId, action: "refund.retry", targetType: "refund", targetId: id });
  return processRefund(id);
}

// Shift the reserved windows together, preserving the price, duration and each unit's buffers.
export async function changePickup(id: string, actorId: string, version: number, requested: Date | "earliest") {
  try {
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM bookings WHERE id = ${id}::uuid FOR UPDATE`;
      const b = await tx.booking.findUniqueOrThrow({ where: { id } });
      if (b.version !== version) throw new AppError("CONFLICT", "Order changed. Reload it and try again.");
      if (!["CONFIRMED", "READY"].includes(b.status) || b.handedOverAt || b.outbound !== "PICKUP" || b.returnMethod !== "SELF_RETURN")
        throw new AppError("CONFLICT", "Only confirmed or ready pickup and self-return orders can be moved.");
      // Resolve the quick option here so time spent filling the form cannot expire it.
      const earliest = Date.now() + BOOKING_RULES.ownerPickupLeadMinutes * MIN;
      const startAt = requested === "earliest" ? new Date(earliest) : requested;
      if (+startAt < earliest)
        throw new AppError("VALIDATION_FAILED", "Choose a pickup time at least five minutes from now.");
      const shift = +startAt - +b.startAt;
      if (!shift) throw new AppError("VALIDATION_FAILED", "Choose a different pickup time.");
      const endAt = new Date(+b.endAt + shift);
      const hours = await branchHours(b.branchId, tx);
      if (![startAt, endAt].every((at) => isOpenAt(hours.openingHours, hours.closed, at)))
        throw new AppError("VALIDATION_FAILED", "The branch must be open for both pickup and return.");
      if (await tx.extension.findFirst({ where: { bookingId: id, status: { in: ["HELD", "PAID"] } } }))
        throw new AppError("CONFLICT", "This order has an extension and cannot be moved.");
      const rows = await tx.allocation.findMany({
        where: { bookingId: id, state: "RESERVED" }, orderBy: { unitId: "asc" },
      });
      if (!rows.length) throw new AppError("CONFLICT", "No reserved units found.");
      const units = await tx.$queryRaw<{status: string}[]>`SELECT status FROM units WHERE id IN (${Prisma.join(rows.map(r => Prisma.sql`${r.unitId}::uuid`))}) ORDER BY id FOR UPDATE`;
      if (units.some(u => u.status !== "READY")) throw new AppError("CONFLICT", "The reserved equipment is unavailable.");
      for (const row of rows) {
        await tx.allocation.update({
          where: { id: row.id, version: row.version, state: "RESERVED" },
          data: { occupiedFrom: new Date(+row.occupiedFrom + shift), occupiedUntil: new Date(+row.occupiedUntil + shift), version: { increment: 1 } },
        });
      }
      await tx.booking.update({ where: { id }, data: { startAt, endAt, version: { increment: 1 } } });
      const change = { previousStart: b.startAt.toISOString(), previousEnd: b.endAt.toISOString(), startAt: startAt.toISOString(), endAt: endAt.toISOString() };
      await tx.bookingEvent.create({ data: { bookingId: id, actorId, type: "pickup_rescheduled", data: change } });
      await audit({ actorId, action: "booking.pickup_rescheduled", targetType: "booking", targetId: id, change }, tx);
    });
  } catch (error) {
    if (isOverlapError(error)) throw new AppError("CONFLICT", "Equipment is already reserved or blocked during this time. Choose another time.");
    throw error;
  }
}
