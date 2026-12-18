// Shared helpers for the e2e journeys.
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { expect, request, type APIRequestContext, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

// Ports follow E2E_SLOT, as in playwright.config.ts.
const slot = Number(process.env.E2E_SLOT ?? 0);
export const API = `http://localhost:${4100 + slot}/api/v1`;
export const USERAPP = `http://localhost:${3100 + slot}`;
export const DEMO_PASSWORD = "rentsathi-demo-123";

/** A start/end a few days ahead, 14:00–17:00 Pakistan time: inside every demo branch's opening hours. */
export function window(daysAhead = 3, hours = 3) {
  const pkNow = new Date(Date.now() + 5 * 3_600_000);
  const day = new Date(Date.UTC(pkNow.getUTCFullYear(), pkNow.getUTCMonth(), pkNow.getUTCDate() + daysAhead));
  const start = new Date(day.getTime() + (14 - 5) * 3_600_000);
  return { start: start.toISOString(), end: new Date(start.getTime() + hours * 3_600_000).toISOString() };
}

export const uniqueEmail = (tag: string) => `${tag}.${Date.now()}.${Math.floor(Math.random() * 1e6)}@example.test`;

/** Fails on serious or critical WCAG 2.x A/AA problems, and prints what was found. */
export async function expectAccessible(page: Page, label: string) {
  const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  const bad = r.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  const summary = bad.map((v) => `${v.id} (${v.impact}): ${v.help} → ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`);
  expect(summary, `accessibility problems on ${label}`).toEqual([]);
}

/** No horizontal scrolling at the current viewport (U20: nothing clipped at 360 px). */
export async function expectNoHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
}

/** The API allows 10 sign-ins per address in 15 minutes. The suite needs more, so it clears the counters in its own database. */
export async function resetSignInLimit() {
  const url = process.env.E2E_DATABASE_URL ?? "";
  if (!new URL(url).pathname.endsWith("_e2e")) throw new Error("Refusing to touch a database that is not the e2e one");
  const { PrismaClient } = createRequire(resolve(__dirname, "../backend/package.json"))("@prisma/client");
  const db = new PrismaClient({ datasources: { db: { url } } });
  await db.$executeRawUnsafe("DELETE FROM rate_limit_buckets");
  await db.$disconnect();
}

/** Signs in on the one sign-in page; owners and staff land in their workspace. */
export async function workspaceLogin(page: Page, email: string, password = DEMO_PASSWORD) {
  await page.goto(`${USERAPP}/auth`);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/auth"));
}

/** An API session as a browser would have it (cookie + allowed Origin), for setting up data quickly. */
export async function apiAs(email: string, password = DEMO_PASSWORD): Promise<APIRequestContext> {
  const ctx = await request.newContext({ baseURL: `${API}/`, extraHTTPHeaders: { Origin: USERAPP } });
  const r = await ctx.post("auth/login", { data: { email, password } });
  expect(r.status(), await r.text()).toBe(200);
  return ctx;
}

/** Books and pays for a listing through the API (payment simulator). Returns the booking id. */
export async function paidBooking(ctx: APIRequestContext, slug: string, w = window()) {
  const listing = await (await ctx.get(`listings/${slug}`)).json();
  const q = await ctx.post("quotes", { data: { items: [{ listingId: listing.id, quantity: 1 }], start: w.start, end: w.end } });
  expect(q.status(), await q.text()).toBe(201);
  const quote = await q.json();
  const b = await ctx.post("bookings", { data: { quoteId: quote.id, policyVersion: quote.policy.version, acceptPolicy: true }, headers: { "Idempotency-Key": crypto.randomUUID() } });
  expect(b.status(), await b.text()).toBe(201);
  const { bookingId } = await b.json();
  const pay = await (await ctx.post(`bookings/${bookingId}/payment`, { headers: { "Idempotency-Key": crypto.randomUUID() } })).json();
  const done = await ctx.post(`dev/payments/${pay.sessionId}/complete`, { data: { outcome: "success" } });
  expect(done.ok(), await done.text()).toBe(true);
  await expect.poll(async () => (await (await ctx.get(`bookings/${bookingId}`)).json()).status).toBe("CONFIRMED");
  return bookingId as string;
}
