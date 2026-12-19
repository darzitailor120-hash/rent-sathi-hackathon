// Listing availability, compare, and the rental assistant (dictionary + full-text matching, no hosted AI).
import { Router } from "express";
import { z } from "zod";
import {
  cityBySlug, compareQuerySchema, mergeParsed, parseRequest, pkStart, quoteItem, quotePackage, recommendFeedbackSchema,
  recommendRequestSchema, windowQuerySchema,
  type CompareItem, type Recommendation, type RecommendResponse, type Unmet,
} from "@rentsathi/shared";
import { prisma } from "../lib/db";
import {
  understandAssistantMessage,
  transcribeAssistantAudio,
} from "../lib/assistant-understanding";
import { AppError } from "../lib/errors";
import { hit } from "../lib/rate-limit";
import { CARD_INCLUDE, distanceM, isVisible, publicKm, toCard, VISIBLE_LISTING, type CardListing } from "../lib/cards";
import { componentFit, freeUnits, loadBusy, occupiedWindow, readyUnitsByListing } from "../lib/availability";
import { PUBLIC_INCLUDE, PUBLIC_PACKAGE_WHERE, publicPackage } from "./packages";

export const planning = Router();


planning.post("/transcribe", async (req, res) => {
  await hit(`transcribe:ip:${req.ip}`, 10, 60);

  const input = z.object({
    audioBase64: z.string().min(1).max(12_000_000),
    mimeType: z.string().max(100).refine(
      (value) =>
        ["audio/webm", "audio/ogg", "audio/mp4", "audio/wav", "audio/mpeg"]
          .some((type) => value.startsWith(type)),
      "Unsupported audio format",
    ),
  }).strict().parse(req.body);

  const transcript = await transcribeAssistantAudio(
    input.audioBase64,
    input.mimeType,
  );

  if (!transcript) {
    throw new AppError("INTERNAL", "Audio transcription failed");
  }

  res.json({ transcript });
});

// ======================= Listing availability =======================

planning.get("/listings/:slug/availability", async (req, res) => {
  const w = windowQuerySchema.parse(req.query);
  const l = await prisma.listing.findUnique({ where: { slug: String(req.params.slug) }, include: CARD_INCLUDE });
  if (!l || !isVisible(l)) throw new AppError("NOT_FOUND", "Not found");
  const units = (await readyUnitsByListing([l.id])).get(l.id)!;
  const occ = occupiedWindow(l, w.start, w.end);
  const busy = await loadBusy(units, occ.from, occ.until);
  const quote = quoteItem(l, Math.round((w.end.getTime() - w.start.getTime()) / 60_000));
  res.json({
    freeUnits: freeUnits(units, busy, occ.from, occ.until).length,
    quote: quote && { ...quote, deposit: l.deposit, deliveryFee: l.delivery ? l.deliveryFee : null },
  });
});

// ======================= Compare =======================

planning.get("/compare", async (req, res) => {
  const q = compareQuerySchema.parse(req.query);
  const origin = q.lat !== undefined && q.lng !== undefined ? { lat: q.lat, lng: q.lng } : null;
  const rows = await prisma.listing.findMany({ where: { id: { in: q.ids } }, include: CARD_INCLUDE });
  const ready = await readyUnitsByListing(rows.map((r) => r.id));
  const items = q.ids.flatMap((id): CompareItem[] => {
    const l = rows.find((r) => r.id === id);
    if (!l) return [];
    const live = isVisible(l);
    if (!live) {
      // Saved items that went away: show that they are gone, nothing private.
      return [{ id: l.id, slug: l.slug, titleEn: l.titleEn, titleUr: l.titleUr, available: false, status: l.status, photo: null, city: l.branch.city, area: l.branch.area, distanceKm: null, ownerName: l.organization.name, rent: null, method: null, deposit: l.deposit, deliveryFee: null, total: null, inclusions: [], readyUnits: 0 }];
    }
    const card = toCard(l, origin);
    const quote = quoteItem(l, q.hours * 60);
    const deliveryFee = l.delivery ? l.deliveryFee : null;
    return [{
      id: l.id, slug: l.slug, titleEn: l.titleEn, titleUr: l.titleUr, available: true, status: l.status, photo: card.photo,
      city: card.city, area: card.area, distanceKm: card.distanceKm, ownerName: card.ownerName,
      rent: quote?.rent ?? null, method: quote?.method ?? null, deposit: l.deposit, deliveryFee,
      // Total due at checkout for pickup: rent + refundable deposit.
      total: quote ? quote.rent + l.deposit : null,
      inclusions: l.accessories.slice(0, 8),
      readyUnits: ready.get(l.id)!.length,
    }];
  });
  res.json({ items, hours: q.hours });
});

// ======================= Assistant =======================

const WEIGHTS = { task: 0.45, afford: 0.25, proximity: 0.2, rating: 0.1 } as const;
const NEUTRAL_RATING = 0.5; // reviews arrive with completed bookings
const DEFAULT_MINUTES = 24 * 60;
const MAX_CANDIDATES = 200;

const singular = (w: string) => (w.length > 3 ? w.replace(/(es|s)$/, "") : w);

/**
 * Categories whose slug, names or synonyms appear in the request words. Each hit also carries the
 * category's main English word (its first synonym), so "کیمرہ" can be looked for as "camera" in listing text.
 */
async function matchCategories(terms: string[]) {
  const cats = await prisma.category.findMany({ where: { active: true }, select: { id: true, slug: true, nameEn: true, nameUr: true, synonyms: true } });
  const norm = (s: string) => s.toLowerCase();
  const hits = new Map<string, { terms: string[]; primary: string | null }>();
  for (const c of cats) {
    const words = [c.slug, ...c.nameEn.split(/\s+/), c.nameUr, ...c.synonyms].map(norm);
    const matched = terms.filter((t) => words.includes(t) || words.includes(singular(t)));
    if (matched.length) hits.set(c.id, { terms: matched, primary: c.synonyms[0] ? norm(c.synonyms[0]) : null });
  }
  return hits;
}
type CatHits = Awaited<ReturnType<typeof matchCategories>>;

/** Words to look for in a listing for one request term: the term, its singular, and its category's main word. */
function variants(term: string, catHits: CatHits) {
  const out = new Set([term, singular(term)]);
  for (const h of catHits.values()) if (h.terms.includes(term) && h.primary) out.add(h.primary);
  return [...out];
}

const titleHead = (title: string) => singular(title.toLowerCase().split(/[^a-z\u0600-\u06ff]+/).filter((w) => w.length > 1).at(-1) ?? "");

/**
 * Task match, 0–1: category hit 0.3, share of request words found in the listing 0.2,
 * a word in the title 0.1, and the listing says it *is* what was asked for: the title's main noun 0.4,
 * or failing that, the first sentence of the description 0.25 ("Full-frame mirrorless camera for…").
 * The main-noun weight (0.4 × 45% = 0.18) is larger than the most price can add (0.5 × 25% = 0.125),
 * so asking for "projector" always ranks a projector above a cheaper projector screen.
 */
function taskMatch(l: CardListing, terms: string[], catHits: CatHits) {
  const title = `${l.titleEn} ${l.titleUr ?? ""}`.toLowerCase();
  const hay = `${title} ${l.description} ${l.accessories.join(" ")}`.toLowerCase();
  const head = titleHead(l.titleEn);
  const inCategory = !!(l.categoryId && catHits.get(l.categoryId));
  const matched = terms.filter((t) => variants(t, catHits).some((v) => hay.includes(v)));
  const inTitle = terms.some((t) => variants(t, catHits).some((v) => title.includes(v)));
  const isHead = terms.some((t) => variants(t, catHits).some((v) => singular(v) === head));
  const lead = (l.description.split(/[.!?۔]/)[0] ?? "").toLowerCase();
  const inLead = terms.some((t) => variants(t, catHits).some((v) => lead.includes(v)));
  const identity = isHead ? 0.4 : inLead ? 0.25 : 0;
  const score = (inCategory ? 0.3 : 0) + 0.2 * (matched.length / terms.length) + (inTitle ? 0.1 : 0) + identity;
  const fromCategory = inCategory ? catHits.get(l.categoryId!)!.terms : [];
  return { score: Math.min(1, score), matched: [...new Set([...fromCategory, ...matched])] };
}

function textMatches(l: CardListing, terms: string[]) {
  const hay = `${l.titleEn} ${l.titleUr ?? ""} ${l.description} ${l.accessories.join(" ")}`.toLowerCase();
  return terms.filter((t) => hay.includes(t) || hay.includes(singular(t)));
}

const exampleItems = [
  { key: "projector", term: "projector", ur: "پروجیکٹر" },
  { key: "camera", term: "camera", ur: "کیمر" },
  { key: "speakers", term: "speaker", ur: "اسپیکر" },
  { key: "drill", term: "drill", ur: "ڈرل" },
] as const;

// Generic examples need a rentable listing, without a city or a fixed rental window.
planning.get("/recommendations/examples", async (_req, res) => {
  const keys = await Promise.all(exampleItems.map(async ({ key, term, ur }) => {
    const listing = await prisma.listing.findFirst({
      where: {
        ...VISIBLE_LISTING,
        units: { some: { status: "READY" } },
        AND: [
          { OR: [{ hourlyRate: { gt: 0 } }, { dailyRate: { gt: 0 } }] },
          { OR: [
            { titleEn: { contains: term, mode: "insensitive" } },
            { titleUr: { contains: ur } },
            ...(key === "camera" ? [{ category: { slug: "cameras" }, description: { contains: "camera", mode: "insensitive" as const } }] : []),
          ] },
        ],
        NOT: ["screen", "stand", "mount", "case", "cable", "bag", "adapter", "tripod", "drill bits"].map(
          word => ({ titleEn: { endsWith: word, mode: "insensitive" as const } }),
        ),
      },
      select: { id: true },
    });
    return listing ? key : null;
  }));
  res.json(keys.filter(Boolean));
});

planning.post("/recommendations", async (req, res) => {
  await hit(`recommend:ip:${req.ip}`, 60, 60);
  const input = recommendRequestSchema.parse(req.body);
  let selectedCategoryId: string | null = null;
  const categories = await prisma.category.findMany({
    where: { active: true },
    select: { id: true, slug: true, nameEn: true, nameUr: true, synonyms: true },
  });
  const parts = input.messages.map(parseRequest);
  const last = parts.at(-1)!;
  const narrowing = last.singleChoice && parts.length > 1 && (
    !last.terms.length || /\b(these|those|them)\b|ان میں|in mein se/i.test(input.messages.at(-1)!)
  );
  const understood = narrowing ? null : await understandAssistantMessage(input.messages, categories).catch(() => null);
  const parsed = mergeParsed(understood?.newRequest ? parts.slice(-1) : parts);
  const single = parsed.singleChoice === true;
  const shortlist = narrowing && input.previousIds?.length ? input.previousIds : undefined;

  if (understood?.categorySlug) {
    const category = categories.find(
      (item) => item.slug === understood.categorySlug,
    );

    if (category) {
      selectedCategoryId = category.id;
    
      if (parsed.terms.length === 0) {
        parsed.terms = [category.nameEn];
      }
    }
  }

  if (understood) {
    if (understood.itemQuery) {
      const aiQuery = understood.itemQuery.trim();

      if (aiQuery.length > 0) {
        parsed.terms = aiQuery
          .split(/[^\p{L}\p{N}]+/u)
          .filter((term) => term.length > 1)
          .slice(0, 8);
      }
    }

    if (understood.dayOffset !== null && understood.dayOffset >= 0 && understood.dayOffset <= 365)
      parsed.dayOffset = understood.dayOffset;

    if (understood.hour !== null && understood.hour >= 0 && understood.hour <= 23)
      parsed.hour = understood.hour;

    if (understood.minute !== null && understood.minute >= 0 && understood.minute <= 59)
      parsed.minute = understood.minute;

    if (understood.durationMinutes !== null && understood.durationMinutes > 0 && understood.durationMinutes <= 43200)
      parsed.durationMinutes = understood.durationMinutes;

    if (understood.budget !== null && understood.budget >= 0)
      parsed.budget = understood.budget;

    if (understood.depositIncluded !== null)
      parsed.depositIncluded = understood.depositIncluded;

    if (understood.delivery !== null)
      parsed.delivery = understood.delivery;

    if (understood.city && cityBySlug(understood.city))
      parsed.city = understood.city;
  }
  if (input.answers.depositIncluded !== undefined) parsed.depositIncluded = input.answers.depositIncluded;
  if (input.city && !parsed.city && cityBySlug(input.city)) parsed.city = input.city;

  // Only an unidentified item blocks browsing. Timing and budget refine results later.
  const requested = parsed.cityRequests ?? [];
  const multi = requested.length > 1;
  const names: string[] = requested.map(r => cityBySlug(r.slug)!.nameEn);
  if (requested.length) parsed.city = requested[0]!.slug;
  const clarification = selectedCategoryId || understood?.itemQuery?.trim()
    ? null : understood?.clarification?.trim() || null;
  const ask = clarification || !parsed.terms.length ? "item" : null;
  const now = new Date();
  const start = parsed.dayOffset !== undefined && parsed.hour !== undefined ? pkStart(now, parsed.dayOffset, parsed.hour, parsed.minute) : null;
  const minutes = parsed.durationMinutes ?? DEFAULT_MINUTES;
  const end = start ? new Date(start.getTime() + minutes * 60_000) : null;
  const depositInBudget = parsed.budget !== undefined ? parsed.depositIncluded ?? false : null;

  const filters: RecommendResponse["filters"] = {
    terms: parsed.terms, city: multi ? null : parsed.city ?? null, cityRequests: single ? undefined : requested, start: start?.toISOString() ?? null, end: end?.toISOString() ?? null,
    durationMinutes: parsed.durationMinutes ?? null, budget: parsed.budget ?? null,
    depositIncluded: parsed.depositIncluded ?? null, delivery: parsed.delivery ?? null,
    assumedDuration: parsed.durationMinutes === undefined,
  };
  const reply = (body: Omit<RecommendResponse, "filters" | "matcher">) =>
    res.json({ filters, matcher: "keyword", clarification, ...body } satisfies RecommendResponse);

  if (ask) {
    reply({ ask, results: [], packages: [], unmet: [], eventId: null });
    return;
  }

  const city = parsed.city ? cityBySlug(parsed.city) : undefined;
  const origin = input.lat !== undefined && input.lng !== undefined ? { lat: input.lat, lng: input.lng } : city ? { lat: city.lat, lng: city.lng } : null;
  if (multi) parsed.terms = parsed.terms.map(term => term.toLowerCase().replace(/(projector|speaker|chair|camera|drill)s$/, "$1"));
  const catHits = await matchCategories(parsed.terms);

  if (selectedCategoryId && !catHits.has(selectedCategoryId)) {
    catHits.set(selectedCategoryId, {
      terms: parsed.terms,
      primary: null,
    });
  }

  // 1. Task match: dictionary (categories + synonyms) or full text.
  const matches = await prisma.listing.findMany({
    where: {
      ...VISIBLE_LISTING,
      ...(names.length ? { branch: { city: { in: names } } } : {}),
      ...(shortlist ? { id: { in: shortlist } } : {}),
      OR: [
        { categoryId: { in: [...catHits.keys()] } },
        ...parsed.terms.flatMap((t) => [
          { titleEn: { contains: t, mode: "insensitive" as const } },
          { titleUr: { contains: t } },
          { description: { contains: t, mode: "insensitive" as const } },
        ]),
      ],
    },
    include: CARD_INCLUDE,
    orderBy: { id: "asc" },
    take: MAX_CANDIDATES,
  });

  // A projector screen shares the projector category but cannot replace a projector.
  const accessoryHeads = new Set(["screen", "stand", "mount", "case", "cable", "bag", "adapter"]);
  const candidates = single || multi ? matches.filter((listing) => {
    const head = titleHead(listing.titleEn);
    return !accessoryHeads.has(head) || parsed.terms.some((term) => singular(term.toLowerCase()) === head);
  }) : matches;

  const unmet = new Set<Unmet>();
  if (!candidates.length) unmet.add("match");

  // 2. Location: chosen city, else within 50 km of the renter's GPS point.
  const cityMatches = city
    ? candidates.filter((l) => l.branch.city === city.nameEn)
    : [];

  const located = city
    ? single ? cityMatches : candidates
    : candidates.filter((l) => {
        if (input.lat !== undefined && origin) {
          return distanceM(
            origin,
            { lat: l.branch.latitude, lng: l.branch.longitude },
          ) <= 50_000;
        }
        return true;
      });

  if (city && candidates.length && !cityMatches.length) {
    unmet.add("location");
  } else if (candidates.length && !located.length) {
    unmet.add("location");
  }

  // 3. Delivery when asked for.
  const delivering = parsed.delivery ? located.filter((l) => l.delivery) : located;
  if (located.length && !delivering.length) unmet.add("delivery");

  // 4. Availability for the requested window (same rules as checkout).
  const ready = await readyUnitsByListing(delivering.map((l) => l.id));
  const busy = start && end
    ? await loadBusy([...ready.values()].flat(), new Date(start.getTime() - 86_400_000), new Date(end.getTime() + 86_400_000))
    : [];
  const priced = delivering.flatMap((l) => {
    const units = ready.get(l.id)!;
    let free: number | null = null;
    if (start && end) {
      const w = occupiedWindow(l, start, end);
      free = freeUnits(units, busy, w.from, w.until).length;
    }
    if (!units.length || free === 0) return [];
    const q = quoteItem(l, minutes);
    if (!q) return [];
    const deliveryFee = parsed.delivery ? l.deliveryFee : null;
    const total = q.rent + (deliveryFee ?? 0) + (depositInBudget ? l.deposit : 0);
    return [{ l, q, free, deliveryFee, total }];
  });
  if (delivering.length && !priced.length) unmet.add("availability");

  // 5. Hard budget.
  const affordable = parsed.budget !== undefined ? priced.filter((p) => p.total <= parsed.budget!) : priced;
  if (priced.length && !affordable.length) unmet.add("budget");

  // 6. Score: 45% task, 25% affordability, 20% proximity, 10% rating (neutral for now). Ties broken by id.
  const cheapest = Math.min(...affordable.map((p) => p.total));
  const ranked: Recommendation[] = affordable
    .map(({ l, q, free, deliveryFee, total }) => {
      const { score: task, matched } = taskMatch(l, parsed.terms, catHits);
      // Within budget, cheaper helps but must not outweigh getting the right thing.
      const afford = parsed.budget ? 1 - 0.5 * (total / parsed.budget) : 0.5 + 0.5 * (cheapest / total);
      const distM = origin ? distanceM(origin, { lat: l.branch.latitude, lng: l.branch.longitude }) : null;
      const proximity = distM === null ? 0.5 : Math.max(0, 1 - distM / 50_000);
      const score = WEIGHTS.task * task + WEIGHTS.afford * afford + WEIGHTS.proximity * proximity + WEIGHTS.rating * NEUTRAL_RATING;
      const card = toCard(l, origin);
      return {
        kind: "listing" as const, id: l.id, slug: l.slug, titleEn: l.titleEn, titleUr: l.titleUr, photo: card.photo,
        score: Math.round(score * 1000) / 1000,
        facts: {
          matchedTerms: matched, category: l.category ? { nameEn: l.category.nameEn, nameUr: l.category.nameUr } : null,
          city: l.branch.city, area: l.branch.area, distanceKm: input.lat !== undefined ? publicKm(distM) : null,
          method: q.method, rent: q.rent, deliveryFee, deposit: l.deposit, total,
          budget: parsed.budget ?? null, depositInBudget, freeUnits: free,
        },
      };
    })
    .sort((a, b) =>
      Number(b.facts.city === city?.nameEn) -
        Number(a.facts.city === city?.nameEn) ||
      b.score - a.score ||
      a.id.localeCompare(b.id)
    );
  const results = multi && !single
    ? names.flatMap((name, i) => ranked.filter(r => r.facts.city === name).slice(0, requested[i]?.count ?? 3))
    : ranked.slice(0, single ? 1 : requested[0]?.count ?? 3);

  // Packages: offered only when every required component fits the window, location and budget.
  const wantsKit = parsed.terms.some((term) => /^(kits?|packages?|bundles?|کِٹ|پیکج)$/i.test(term));
  const pkgs = ((single || multi || requested[0]?.count) && !wantsKit) || (single && results.length) ? [] : await prisma.package.findMany({
    where: {
      ...PUBLIC_PACKAGE_WHERE,
      ...(shortlist ? { id: { in: shortlist } } : {}),
      OR: [
        { items: { some: { listing: { categoryId: { in: [...catHits.keys()] } } } } },
        ...parsed.terms.map((t) => ({ titleEn: { contains: t, mode: "insensitive" as const } })),
      ],
    },
    include: PUBLIC_INCLUDE,
    orderBy: { id: "asc" },
    take: 20,
  });
  const packageResults: Recommendation[] = [];
  for (const raw of pkgs) {
    const p = publicPackage(raw);
    if (!p || (names.length ? !names.includes(p.branch.city) : single && city && p.branch.city !== city.nameEn)) continue;
    const required = p.items.filter((i) => !i.optional);
    if (parsed.delivery && required.some((i) => !i.listing.delivery)) continue;
    const pReady = await readyUnitsByListing(required.map((i) => i.listingId));
    let free: number | null = null;
    if (start && end) {
      const comps = required.map((i) => ({ id: i.listingId, quantity: i.quantity, unitIds: pReady.get(i.listingId)!, prepBufferMinutes: i.listing.prepBufferMinutes, turnaroundMinutes: i.listing.turnaroundMinutes }));
      const pBusy = await loadBusy(comps.flatMap((c) => c.unitIds), new Date(start.getTime() - 86_400_000), new Date(end.getTime() + 86_400_000));
      if (!componentFit(comps, pBusy, start, end).every((f) => f.ok)) continue;
      free = 1;
    } else if (required.some((i) => pReady.get(i.listingId)!.length < i.quantity)) continue;
    const quote = quotePackage(required.map((i) => ({ listingId: i.listingId, quantity: i.quantity, optional: false, deposit: i.listing.deposit, hourlyRate: i.listing.hourlyRate, dailyRate: i.listing.dailyRate, minDurationMinutes: i.listing.minDurationMinutes })), p.discountBps, minutes);
    if (quote.missingRate.length) continue;
    const deliveryFee = parsed.delivery ? Math.max(...required.map((i) => i.listing.deliveryFee)) : null;
    const total = quote.rentAfterDiscount + (deliveryFee ?? 0) + (depositInBudget ? quote.deposit : 0);
    if (parsed.budget !== undefined && total > parsed.budget) continue;
    const first = required[0]!.listing;
    packageResults.push({
      kind: "package", id: p.id, slug: p.slug, titleEn: p.titleEn, titleUr: p.titleUr, photo: toCard(first).photo, score: 0,
      facts: {
        matchedTerms: parsed.terms.filter((t) => p.titleEn.toLowerCase().includes(t) || required.some((i) => textMatches(i.listing, [t]).length || (i.listing.categoryId && catHits.get(i.listing.categoryId)?.terms.includes(t)))),
        category: null, city: p.branch.city, area: p.branch.area, distanceKm: null,
        method: null, rent: quote.rentAfterDiscount, deliveryFee, deposit: quote.deposit, total,
        budget: parsed.budget ?? null, depositInBudget, freeUnits: free,
        itemCount: required.reduce((s, i) => s + i.quantity, 0), discountBps: p.discountBps,
      },
    });
    if (packageResults.length === (single ? 1 : 2)) break;
  }

  // Anonymous log: structured filters only. No message text, no user id, no location.
  const event = await prisma.recommendationEvent.create({
    data: {
      filters: { terms: parsed.terms, city: parsed.city ?? null, hasStart: !!start, durationMinutes: parsed.durationMinutes ?? null, budget: parsed.budget ?? null, depositIncluded: parsed.depositIncluded ?? null, delivery: parsed.delivery ?? null },
      resultIds: [...results, ...packageResults].map((r) => r.id),
      resultCount: results.length + packageResults.length,
      matcher: "keyword",
    },
  });

  const allRecommendations = [...results, ...packageResults];
  
  const locationFallback = Boolean(
    !multi && city &&
    allRecommendations.length > 0 &&
    !allRecommendations.some((item) => item.facts.city === city.nameEn)
  );
  
  reply({
    ask: null,
    results,
    packages: packageResults,
    unmet: results.length ? [] : [...unmet],
    eventId: event.id,
    locationFallback,
  });
});

planning.post("/recommendations/:id/feedback", async (req, res) => {
  await hit(`recommend-feedback:ip:${req.ip}`, 30, 60);
  const id = z.string().uuid().parse(req.params.id);
  const input = recommendFeedbackSchema.parse(req.body);
  const ev = await prisma.recommendationEvent.findUnique({ where: { id } });
  if (!ev) throw new AppError("NOT_FOUND", "Not found");
  // Only a result that was actually shown can be recorded as clicked.
  if (input.clickedId && !ev.resultIds.includes(input.clickedId)) throw new AppError("VALIDATION_FAILED", "Unknown result", { clickedId: ["Not in these results"] });
  await prisma.recommendationEvent.update({
    where: { id },
    data: { ...(input.helpful !== undefined ? { helpful: input.helpful } : {}), ...(input.clickedId ? { clickedId: input.clickedId } : {}) },
  });
  res.status(204).end();
});
