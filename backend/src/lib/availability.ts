// Unit availability, computed from the allocations table. The same functions serve the listing page,
// packages, compare and the assistant, so they can never disagree. Checkout (phase 3) re-checks inside
// its transaction and the exclusion constraint is the final guard.
import { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { AppError } from "./errors";

/** States that occupy a unit. RELEASED rows are kept only as history. */
export const ACTIVE_STATES = ["HELD", "RESERVED", "OUT", "RETURNED", "MAINTENANCE", "BLOCKED"] as const;

export interface Busy { unitId: string; from: Date; until: Date }

export interface Buffered {
  id: string;
  prepBufferMinutes: number;
  turnaroundMinutes: number;
}

/** A rental [start, end) occupies the unit from start − prep buffer until end + turnaround. */
export const occupiedWindow = (l: Buffered, start: Date, end: Date) => ({
  from: new Date(start.getTime() - l.prepBufferMinutes * 60_000),
  until: new Date(end.getTime() + l.turnaroundMinutes * 60_000),
});

export async function loadBusy(unitIds: string[], from: Date, until: Date): Promise<Busy[]> {
  if (!unitIds.length) return [];
  return prisma.allocation.findMany({
    where: { unitId: { in: unitIds }, state: { in: [...ACTIVE_STATES] }, occupiedFrom: { lt: until }, occupiedUntil: { gt: from } },
    select: { unitId: true, occupiedFrom: true, occupiedUntil: true },
    orderBy: [{ occupiedFrom: "asc" }],
  }).then((rows) => rows.map((r) => ({ unitId: r.unitId, from: r.occupiedFrom, until: r.occupiedUntil })));
}

/** Unit ids (stable order) with no busy interval overlapping [from, until). */
export function freeUnits(unitIds: string[], busy: Busy[], from: Date, until: Date): string[] {
  const blocked = new Set(busy.filter((b) => b.from < until && b.until > from).map((b) => b.unitId));
  return unitIds.filter((id) => !blocked.has(id)).sort();
}

export interface Component extends Buffered {
  quantity: number;
  unitIds: string[];
}

/** For each component, how many units are free in the rental window. */
export function componentFit(components: Component[], busy: Busy[], start: Date, end: Date) {
  return components.map((c) => {
    const w = occupiedWindow(c, start, end);
    const free = freeUnits(c.unitIds, busy, w.from, w.until).length;
    return { id: c.id, needed: c.quantity, free, ok: free >= c.quantity };
  });
}

/**
 * Earliest start ≥ `from` (within `horizonDays`) where every component has enough free units for
 * `durationMs`. Candidate starts are `from` plus the moments units become free, so the answer is exact.
 */
export function nextCommonSlot(components: Component[], busy: Busy[], from: Date, durationMs: number, horizonDays = 30): Date | null {
  const horizon = from.getTime() + horizonDays * 86_400_000;
  const maxPrep = Math.max(0, ...components.map((c) => c.prepBufferMinutes)) * 60_000;
  const candidates = [from.getTime(), ...busy.map((b) => b.until.getTime() + maxPrep)]
    .filter((t) => t >= from.getTime() && t <= horizon)
    .sort((a, b) => a - b);
  for (const t of new Set(candidates)) {
    // Round up to the next quarter hour so the suggestion is a time a person would pick.
    const start = new Date(Math.ceil(t / 900_000) * 900_000);
    if (componentFit(components, busy, start, new Date(start.getTime() + durationMs)).every((f) => f.ok)) return start;
  }
  return null;
}

/** READY units per listing, sorted for stable allocation order. */
export async function readyUnitsByListing(listingIds: string[]) {
  const units = await prisma.unit.findMany({
    where: { listingId: { in: listingIds }, status: "READY" },
    select: { id: true, listingId: true },
    orderBy: { id: "asc" },
  });
  const map = new Map<string, string[]>(listingIds.map((id) => [id, []]));
  for (const u of units) map.get(u.listingId)!.push(u.id);
  return map;
}

/** Turns the exclusion-constraint error (SQLSTATE 23P01) into a 409 the UI can explain. */
export function isOverlapError(e: unknown) {
  if (e instanceof Prisma.PrismaClientKnownRequestError) {
    return e.code === "P2004" || /23P01|allocations_no_overlap/.test(JSON.stringify(e.meta ?? {}) + e.message);
  }
  if (e instanceof Prisma.PrismaClientUnknownRequestError) return /23P01|allocations_no_overlap/.test(e.message);
  return false;
}

export const overlapConflict = () => new AppError("CONFLICT", "That time overlaps another booking or block on this unit.");
