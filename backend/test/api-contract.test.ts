// The API document is generated from the routers; these checks keep its security claims honest:
// every route it says needs a session answers 401 without one, public ones don't, and role-gated ones
// answer 403 to a plain signed-in user.
import { describe, expect, it } from "vitest";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { buildDocument, listRoutes, PUBLIC, rolesFor } from "../scripts/openapi";
import { app, ORIGIN, register, resetRateLimits } from "./helpers";

const fill = (path: string) => path.replace(/:(\w+)/g, (_, name: string) => (/slug|file|stage/.test(name) ? "x" : randomUUID()));
const call = (agent: ReturnType<typeof request> | ReturnType<typeof request.agent>, method: string, path: string) =>
  (agent as unknown as Record<string, (p: string) => request.Test>)[method.toLowerCase()]!(fill(path)).set("Origin", ORIGIN).send({});

describe("API contract", () => {
  const routes = listRoutes().filter((r) => !r.path.startsWith("/api/v1/dev"));

  it("docs/openapi.json is current", () => {
    const file = readFileSync(resolve(import.meta.dirname, "../../docs/openapi.json"), "utf8");
    expect(JSON.parse(file)).toEqual(JSON.parse(JSON.stringify(buildDocument())));
  });

  it("every route that isn't public answers 401 without a session; public ones don't", async () => {
    await resetRateLimits();
    const wrong: string[] = [];
    for (const r of routes) {
      const res = await call(request(app), r.method, r.path);
      const isPublic = PUBLIC.has(`${r.method} ${r.path}`);
      if (isPublic ? res.status === 401 && !r.path.includes("/health/ops") && !r.path.includes("webhooks") : res.status !== 401) {
        wrong.push(`${r.method} ${r.path} → ${res.status} (documented ${isPublic ? "public" : "signed-in"})`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it("role-gated routes answer 403 to a signed-in user without the role", async () => {
    await resetRateLimits();
    const u = await register("plain");
    const wrong: string[] = [];
    for (const r of routes.filter((x) => rolesFor(x.path))) {
      const res = await call(u.c.agent, r.method, `${r.path}`);
      if (res.status !== 403) wrong.push(`${r.method} ${r.path} → ${res.status}`);
    }
    expect(wrong).toEqual([]);
  });
});
