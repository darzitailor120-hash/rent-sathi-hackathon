// Generates docs/openapi.json from the live Express routers (so no route can be missing) plus the shared Zod
// schemas for request bodies. `--check` fails when the committed document is out of date (used in CI).
//   pnpm openapi          write docs/openapi.json
//   pnpm openapi --check  exit 1 if it differs
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import type { ZodTypeAny } from "zod";
import { zodToJsonSchema } from "zod-to-json-schema";
import * as shared from "@rentsathi/shared";
import { createApp } from "../src/app";

export type RouteInfo = { method: string; path: string };

/** Every route the app serves, read from the routers themselves. */
export function listRoutes(): RouteInfo[] {
  const app = createApp() as unknown as { router: { stack: Layer[] } };
  type Layer = { route?: { path: string; methods: Record<string, boolean> }; handle?: { stack?: Layer[] } };
  const out: RouteInfo[] = [];
  const walk = (stack: Layer[]) => {
    for (const l of stack) {
      if (l.route) for (const m of Object.keys(l.route.methods)) out.push({ method: m.toUpperCase(), path: `/api/v1${l.route.path}` });
      else if (l.handle?.stack) walk(l.handle.stack);
    }
  };
  for (const l of app.router.stack) if (l.handle?.stack) walk(l.handle.stack);
  return out;
}

/** Routes anyone may call. Everything else needs the session cookie (and is tested to answer 401 without it). */
export const PUBLIC = new Set([
  "POST /api/v1/webhooks/payments", "GET /api/v1/health", "GET /api/v1/health/ops",
  "POST /api/v1/auth/register", "POST /api/v1/auth/login", "POST /api/v1/auth/logout", "POST /api/v1/auth/recover", "POST /api/v1/auth/reset",
  "GET /api/v1/listings/:slug/availability", "GET /api/v1/compare", "POST /api/v1/recommendations", "POST /api/v1/recommendations/:id/feedback",
  "GET /api/v1/categories", "GET /api/v1/listings", "GET /api/v1/listings/:slug", "GET /api/v1/media/listing-photos/:file",
  "GET /api/v1/packages", "GET /api/v1/packages/:slug", "GET /api/v1/packages/:slug/availability",
  "GET /api/v1/policies/current", "GET /api/v1/fulfillment", "GET /api/v1/dev/mail",
]);

/** Platform roles by path; org-scoped routes additionally check membership and branch (404 otherwise). */
export function rolesFor(path: string): string[] | null {
  if (path.startsWith("/api/v1/finance")) return ["FINANCE", "ADMIN"];
  if (path.startsWith("/api/v1/admin/disputes")) return ["ADMIN", "SUPPORT"];
  if (path.startsWith("/api/v1/admin/ops")) return ["ADMIN", "FINANCE", "SUPPORT"];
  if (path.startsWith("/api/v1/admin")) return ["ADMIN"];
  return null;
}

const s = shared as unknown as Record<string, ZodTypeAny>;
/** Request bodies (JSON unless noted) and query schemas, by "METHOD path". */
const BODIES: Record<string, string | { raw: string }> = {
  "POST /api/v1/auth/register": "registerSchema", "POST /api/v1/auth/login": "loginSchema",
  "POST /api/v1/auth/recover": "recoverSchema", "POST /api/v1/auth/reset": "resetPasswordSchema", "PATCH /api/v1/me": "updateProfileSchema",
  "POST /api/v1/recommendations": "recommendRequestSchema", "POST /api/v1/recommendations/:id/feedback": "recommendFeedbackSchema",
  "POST /api/v1/owner/organizations": "onboardingSchema", "PATCH /api/v1/owner/organizations/:id": "updateOrganizationSchema",
  "POST /api/v1/owner/organizations/:id/files": { raw: "application/pdf, image/jpeg, image/png" },
  "POST /api/v1/owner/listings": "createListingSchema", "PATCH /api/v1/owner/listings/:id": "updateListingSchema",
  "POST /api/v1/owner/listings/:id/media": { raw: "image/jpeg, image/png, image/webp" },
  "POST /api/v1/owner/listings/:id/units": "unitSchema", "PATCH /api/v1/owner/units/:unitId": "updateUnitSchema",
  "POST /api/v1/owner/blocks": "blockInputSchema", "POST /api/v1/owner/packages": "packageInputSchema", "PATCH /api/v1/owner/packages/:id": "updatePackageSchema",
  "POST /api/v1/quotes": "quoteRequestSchema", "POST /api/v1/bookings": "createBookingSchema",
  "POST /api/v1/bookings/:id/cancel": "cancelSchema", "POST /api/v1/owner/orders/:id/cancel": "cancelSchema",
  "POST /api/v1/owner/orders/:id/ready": "prepChecklistSchema",
  "POST /api/v1/bookings/:id/evidence": { raw: "image/jpeg, image/png, image/webp" }, "POST /api/v1/owner/orders/:id/evidence": { raw: "image/jpeg, image/png, image/webp" },
  "POST /api/v1/owner/orders/:id/handover": "handoverSchema", "POST /api/v1/owner/orders/:id/return": "returnSchema",
  "POST /api/v1/owner/orders/:id/claim": "claimSchema", "POST /api/v1/owner/disputes/:id/responses": "disputeResponseSchema",
  "POST /api/v1/disputes/:id/responses": "disputeResponseSchema", "POST /api/v1/bookings/:id/inspections/:unitId/:stage/note": "renterNoteSchema",
  "POST /api/v1/bookings/:id/extend": "extendSchema", "POST /api/v1/admin/disputes/:id/resolve": "resolveDisputeSchema",
  "POST /api/v1/admin/verifications/:id/decision": "adminDecisionSchema", "POST /api/v1/admin/listings/:id/decision": "adminDecisionSchema",
  "PUT /api/v1/owner/branches/:id/settings": "branchSettingsSchema", "POST /api/v1/owner/branches/:id/closures": "closureSchema",
  "POST /api/v1/owner/organizations/:orgId/staff": "staffAddSchema", "PATCH /api/v1/owner/organizations/:orgId/staff/:memberId": "staffScopeSchema",
  "PUT /api/v1/owner/organizations/:orgId/payout-account": "payoutAccountSchema", "POST /api/v1/finance/payouts": "payoutCreateSchema",
  "POST /api/v1/owner/tasks/:id": "taskActionSchema", "POST /api/v1/owner/orders/:id/reschedule": "rescheduleSchema",
  "POST /api/v1/bookings/:id/reschedule": "rescheduleSchema", "POST /api/v1/owner/orders/:id/no-show": "noShowSchema",
};
const QUERIES: Record<string, string> = {
  "GET /api/v1/listings": "searchQuerySchema", "GET /api/v1/compare": "compareQuerySchema", "GET /api/v1/owner/calendar": "calendarQuerySchema",
  "GET /api/v1/bookings": "bookingListSchema", "GET /api/v1/owner/metrics": "scopeQuerySchema", "GET /api/v1/owner/statements": "scopeQuerySchema",
  "GET /api/v1/owner/statements.csv": "scopeQuerySchema",
};
/** Actions where a repeated request must not repeat the effect: they require an Idempotency-Key header. */
const IDEMPOTENT = /\/(bookings|payment|cancel|handover|return|inspection\/clear|claim|extend|resolve|retry|payouts|reschedule)$|^POST \/api\/v1\/bookings$/;

const tagOf = (path: string) => {
  const p = path.replace("/api/v1/", "").split("/");
  if (p[0] === "owner" || p[0] === "admin" || p[0] === "finance" || p[0] === "me") return `${p[0]}${p[1] ? `/${p[1].replace(/\.csv$/, "")}` : ""}`;
  return p[0]!;
};
const summaryOf = (method: string, path: string) =>
  `${method} ${path.replace("/api/v1", "")}`.replace(/:(\w+)/g, "{$1}");

const toSchema = (name: string) => {
  const schema = s[name];
  if (!schema) throw new Error(`Unknown shared schema ${name}`);
  const json = zodToJsonSchema(schema, { target: "openApi3", $refStrategy: "none" }) as Record<string, unknown>;
  delete json.$schema;
  return json;
};

export function buildDocument() {
  const routes = listRoutes().filter((r) => !r.path.startsWith("/api/v1/dev"));
  const keys = new Set(routes.map((r) => `${r.method} ${r.path}`));
  for (const k of [...Object.keys(BODIES), ...Object.keys(QUERIES), ...PUBLIC]) {
    if (!k.includes("/dev/") && !keys.has(k)) throw new Error(`openapi.ts mentions ${k}, which the app doesn't serve`);
  }
  const paths: Record<string, Record<string, unknown>> = {};
  for (const r of routes.sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method))) {
    const key = `${r.method} ${r.path}`;
    const oaPath = r.path.replace("/api/v1", "").replace(/:(\w+)/g, "{$1}");
    const params = [...r.path.matchAll(/:(\w+)/g)].map((m) => ({ name: m[1], in: "path", required: true, schema: { type: "string" } }));
    const isPublic = PUBLIC.has(key);
    const roles = rolesFor(r.path);
    const op: Record<string, unknown> = {
      tags: [tagOf(r.path)],
      summary: summaryOf(r.method, r.path),
      security: isPublic ? [] : [{ session: [] }],
      parameters: [...params],
      responses: {
        "200": { description: "OK" },
        ...(isPublic ? {} : { "401": { $ref: "#/components/responses/Unauthenticated" } }),
        ...(roles ? { "403": { $ref: "#/components/responses/Forbidden" } } : {}),
        "404": { $ref: "#/components/responses/NotFound" },
        ...(r.method !== "GET" ? { "409": { $ref: "#/components/responses/Conflict" }, "422": { $ref: "#/components/responses/ValidationFailed" } } : {}),
        "429": { $ref: "#/components/responses/RateLimited" },
      },
    };
    if (roles) op["x-platform-roles"] = roles;
    if (r.path.startsWith("/api/v1/owner")) op["x-scope"] = "organization membership and branch; other organizations get 404";
    if (key === "POST /api/v1/webhooks/payments") { op.security = []; op.description = "Payment provider events, signed with HMAC in `x-sim-signature`. Mounted before the JSON parser and CSRF check."; }
    if (key === "GET /api/v1/health/ops") op.description = "Operational status for monitors. `Authorization: Bearer <OPS_TOKEN>`; 503 on a critical alert; 404 when OPS_TOKEN is unset.";
    if (IDEMPOTENT.test(r.path) && r.method === "POST" || IDEMPOTENT.test(key)) {
      (op.parameters as unknown[]).push({ name: "Idempotency-Key", in: "header", required: true, schema: { type: "string", pattern: "^[\\w-]{8,100}$" } });
    }
    const body = BODIES[key];
    if (body) op.requestBody = typeof body === "string"
      ? { required: true, content: { "application/json": { schema: toSchema(body) } } }
      : { required: true, description: `Raw file bytes; the server checks the real content (${body.raw}).`, content: Object.fromEntries(body.raw.split(", ").map((t) => [t, { schema: { type: "string", format: "binary" } }])) };
    const query = QUERIES[key];
    if (query) {
      const q = toSchema(query) as { properties?: Record<string, unknown>; required?: string[] };
      for (const [name, schema] of Object.entries(q.properties ?? {})) (op.parameters as unknown[]).push({ name, in: "query", required: q.required?.includes(name) ?? false, schema });
    }
    if (r.path.endsWith(".csv")) op.responses = { ...(op.responses as object), "200": { description: "CSV statement", content: { "text/csv": { schema: { type: "string" } } } } };
    (paths[oaPath] ??= {})[r.method.toLowerCase()] = op;
  }

  const err = (description: string, code: string) => ({ description, content: { "application/json": { schema: { $ref: "#/components/schemas/Error" }, example: { code, message: description, requestId: "…" } } } });
  return {
    openapi: "3.1.0",
    info: {
      title: "RentSathi API",
      version: "1.0.0",
      description: [
        "Equipment rental marketplace API (Pakistan). All money is integer paisa (PKR × 100). Times are ISO 8601; the business day is Pakistan time (UTC+5).",
        "Sign in with POST /auth/login: the session is an HttpOnly cookie (`rs_session`). Browsers must send an allowed `Origin` on state-changing requests.",
        "Errors: 401 not signed in, 403 role not allowed, 404 not found or not yours, 409 state conflict, 422 invalid input (`fieldErrors`), 429 too many requests. Every response carries `x-request-id`.",
        "Payments run on a simulator unless PAYMENT_PROVIDER=live. This document is generated from the routers: `pnpm --filter @rentsathi/backend openapi`.",
      ].join("\n\n"),
    },
    servers: [{ url: "http://localhost:4000/api/v1", description: "Local" }],
    tags: [...new Set(Object.values(paths).flatMap((ops) => Object.values(ops).flatMap((o) => (o as { tags: string[] }).tags)))].sort().map((name) => ({ name })),
    paths,
    components: {
      securitySchemes: { session: { type: "apiKey", in: "cookie", name: "rs_session" } },
      schemas: {
        Error: { type: "object", required: ["code", "message"], properties: { code: { type: "string" }, message: { type: "string" }, fieldErrors: { type: "object", additionalProperties: { type: "array", items: { type: "string" } } }, requestId: { type: "string" } } },
      },
      responses: {
        Unauthenticated: err("Please sign in", "UNAUTHENTICATED"),
        Forbidden: err("Not allowed", "FORBIDDEN"),
        NotFound: err("Not found", "NOT_FOUND"),
        Conflict: err("The record changed or is in the wrong state", "CONFLICT"),
        ValidationFailed: err("Invalid input", "VALIDATION_FAILED"),
        RateLimited: err("Too many attempts", "RATE_LIMITED"),
      },
    },
  };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.dirname, "openapi.ts");
if (isMain) {
  const file = resolve(import.meta.dirname, "../../docs/openapi.json");
  const text = `${JSON.stringify(buildDocument(), null, 2)}\n`;
  if (process.argv.includes("--check")) {
    let current = "";
    try { current = readFileSync(file, "utf8"); } catch { /* missing */ }
    if (current !== text) {
      console.error("docs/openapi.json is out of date. Run: pnpm --filter @rentsathi/backend openapi");
      process.exit(1);
    }
    console.log("docs/openapi.json is up to date");
  } else {
    writeFileSync(file, text);
    console.log(`wrote ${file} (${Object.keys(JSON.parse(text).paths).length} paths)`);
  }
  process.exit(0);
}
