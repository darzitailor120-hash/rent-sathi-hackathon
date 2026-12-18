import { beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { prisma } from "../src/lib/db";
import { heartbeat, opsAlerts, opsStatus } from "../src/lib/monitoring";
import { app, PASSWORD, register, resetRateLimits } from "./helpers";
import { adminClient } from "./fixtures";

beforeEach(() => resetRateLimits());
const MIN = 60_000;

describe("monitoring", () => {
  it("reports the worker as ok, stale or failing from its heartbeat", async () => {
    await prisma.workerHeartbeat.deleteMany({ where: { name: "worker" } });
    expect((await opsStatus()).worker.status).toBe("never_seen");
    const started = new Date();
    await heartbeat("worker", started, true);
    let s = await opsStatus();
    expect(s.worker.status).toBe("ok");
    expect(s.alerts.find((a) => a.kind === "worker")).toBeUndefined();

    // Nothing for three minutes: stale, critical.
    s = await opsStatus(new Date(Date.now() + 3 * MIN));
    expect(s.worker.status).toBe("stale");
    expect(s.status).toBe("critical");

    for (let i = 0; i < 3; i++) await heartbeat("worker", started, false, new Error("database unreachable"));
    s = await opsStatus();
    expect(s.worker).toMatchObject({ status: "failing", consecutiveFailures: 3 });
    expect(s.alerts.find((a) => a.kind === "worker")?.message).toContain("database unreachable");
    await heartbeat("worker", started, true);
    expect((await opsStatus()).worker).toMatchObject({ status: "ok", consecutiveFailures: 0 });
  });

  it("flags a stuck hold and raises one ops alert per hour for it", async () => {
    await heartbeat("worker", new Date(), true);
    const b = await prisma.booking.findFirst({ where: { status: "HELD" } });
    if (!b) return; // nothing held in this database
    // Pretend the hold expired 10 minutes ago and nothing released it.
    await prisma.booking.update({ where: { id: b.id }, data: { holdExpiresAt: new Date(Date.now() - 10 * MIN) } });
    const s = await opsStatus();
    expect(s.counts.stuckHolds).toBeGreaterThanOrEqual(1);
    expect(s.alerts.find((a) => a.kind === "stuck_holds")?.severity).toBe("critical");
    const at = new Date();
    await opsAlerts(at);
    await opsAlerts(at);
    expect(await prisma.outbox.count({ where: { dedupeKey: `ops-alert:stuck_holds:${at.toISOString().slice(0, 13)}` } })).toBe(1);
    await prisma.booking.update({ where: { id: b.id }, data: { holdExpiresAt: b.holdExpiresAt } });
  });

  it("platform staff can read the ops status; others can't; the token endpoint is off without a token", async () => {
    const admin = await adminClient();
    const ok = await admin.c.get("/admin/ops");
    expect(ok.status).toBe(200);
    expect(ok.body).toHaveProperty("worker.status");
    expect(ok.body).toHaveProperty("counts.failedJobs");
    const fin = await register("finance");
    await prisma.user.update({ where: { id: fin.id }, data: { platformRoles: ["FINANCE"] } });
    await fin.c.post("/auth/login", { email: fin.email, password: PASSWORD });
    expect((await fin.c.get("/admin/ops")).status).toBe(200);
    const renter = await register("renter");
    expect((await renter.c.get("/admin/ops")).status).toBe(403);
    expect((await request(app).get("/api/v1/admin/ops")).status).toBe(401);
    expect((await request(app).get("/api/v1/health/ops").set("authorization", "Bearer x")).status).toBe(404);
  });

  it("echoes a caller's request id so logs can be traced end to end", async () => {
    const res = await request(app).get("/api/v1/health").set("x-request-id", "monitor-check-0001");
    expect(res.headers["x-request-id"]).toBe("monitor-check-0001");
    expect(res.body).toMatchObject({ status: "ok", db: "up" });
  });
});
