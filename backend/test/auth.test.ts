import { beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { prisma } from "../src/lib/db";
import { app, client, PASSWORD, register, resetRateLimits, tokenFromMail, uniqueEmail } from "./helpers";

beforeEach(() => resetRateLimits());

describe("register", () => {
  it("creates the account, signs in with an HttpOnly cookie and stores only hashes", async () => {
    const c = client();
    const email = uniqueEmail();
    const local = String(Math.floor(Math.random() * 1e7)).padStart(7, "0"); // unique per run: test DB keeps data
    const res = await c.post("/auth/register", { name: "Ayesha", email: email.toUpperCase(), phone: `0300 ${local}`, password: PASSWORD });
    expect(res.status).toBe(201);
    const cookie = String(res.headers["set-cookie"]);
    expect(cookie).toMatch(/rs_session=/);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);

    const me = await c.get("/me");
    expect(me.status).toBe(200);
    expect(me.body).toMatchObject({ email, name: "Ayesha", platformRoles: [], memberships: [] });

    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    expect(user.phone).toBe(`+92300${local}`);
    expect(user.passwordHash).toMatch(/^\$argon2id\$/);
    const session = await prisma.session.findFirstOrThrow({ where: { userId: user.id } });
    expect(cookie).not.toContain(session.tokenDigest);
  });

  it("sends no verification email; the account works immediately", async () => {
    const { email } = await register("noverify");
    const { listMail } = await import("../src/lib/mailer");
    expect((await listMail(200)).some((m) => m.to === email)).toBe(false);
  });

  it("rejects a duplicate email (case-insensitive) with 409", async () => {
    const { email } = await register();
    const res = await client().post("/auth/register", { name: "Again", email: email.toUpperCase(), password: PASSWORD });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("CONFLICT");
    expect(res.body.requestId).toBeTruthy();
  });

  it("rejects client-supplied roles and other unexpected fields with 422", async () => {
    const res = await client().post("/auth/register", { name: "Mallory", email: uniqueEmail(), password: PASSWORD, platformRoles: ["ADMIN"] });
    expect(res.status).toBe(422);
    expect(res.body.code).toBe("VALIDATION_FAILED");
    expect(await prisma.user.count({ where: { name: "Mallory" } })).toBe(0);
  });

  it("returns field errors for short password and bad phone", async () => {
    const res = await client().post("/auth/register", { name: "X Y", email: uniqueEmail(), password: "short", phone: "12345" });
    expect(res.status).toBe(422);
    expect(Object.keys(res.body.fieldErrors)).toEqual(expect.arrayContaining(["password", "phone"]));
  });
});

describe("login / logout / sessions", () => {
  it("gives the same error for wrong password and unknown email", async () => {
    const { email } = await register();
    const wrong = await client().post("/auth/login", { email, password: "wrong-password-123" });
    const unknown = await client().post("/auth/login", { email: uniqueEmail("nobody"), password: PASSWORD });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body.message).toBe(unknown.body.message);
  });

  it("rotates the session on login and revokes it on logout", async () => {
    const { c, email } = await register();
    const before = await prisma.session.findMany({ where: { user: { email }, revokedAt: null } });
    expect((await c.post("/auth/login", { email, password: PASSWORD })).status).toBe(200);
    const after = await prisma.session.findMany({ where: { user: { email }, revokedAt: null } });
    expect(after).toHaveLength(1);
    expect(after[0]!.id).not.toBe(before[0]!.id);

    expect((await c.post("/auth/logout")).status).toBe(204);
    expect((await c.get("/me")).status).toBe(401);
  });

  it("lets a user list and revoke their own sessions but not someone else's", async () => {
    const { email } = await register();
    const phone = client();
    await phone.post("/auth/login", { email, password: PASSWORD });
    const laptop = client();
    await laptop.post("/auth/login", { email, password: PASSWORD });

    const list = await laptop.get("/me/sessions");
    const other = list.body.items.find((s: { current: boolean }) => !s.current);
    expect(list.body.items.length).toBeGreaterThanOrEqual(2);

    const stranger = (await register("stranger")).c;
    expect((await stranger.del(`/me/sessions/${other.id}`)).status).toBe(404);

    expect((await laptop.del(`/me/sessions/${other.id}`)).status).toBe(204);
    expect((await phone.get("/me")).status).toBe(401);
    expect((await laptop.get("/me")).status).toBe(200);
  });

  it("throttles repeated login attempts with 429", async () => {
    const email = uniqueEmail("brute");
    const c = client();
    let last = 0;
    for (let i = 0; i < 11; i++) last = (await c.post("/auth/login", { email, password: "nope-nope-nope" })).status;
    expect(last).toBe(429);
  });

  it("does not count successful sign-ins toward the limit", async () => {
    const { email } = await register();
    for (let i = 0; i < 12; i++) expect((await client().post("/auth/login", { email, password: PASSWORD })).status).toBe(200);
  });
});

describe("password recovery", () => {
  it("answers identically for known and unknown emails", async () => {
    const { email } = await register();
    const known = await client().post("/auth/recover", { email });
    const unknown = await client().post("/auth/recover", { email: uniqueEmail("ghost") });
    expect(known.status).toBe(200);
    expect(unknown.body).toEqual(known.body);
  });

  it("resets the password, revokes all sessions and makes the link single-use", async () => {
    const { c, email } = await register();
    await client().post("/auth/recover", { email });
    const token = await tokenFromMail(email, "reset");

    const res = await client().post("/auth/reset", { token, password: "a-brand-new-password" });
    expect(res.status).toBe(200);
    expect((await c.get("/me")).status).toBe(401); // old session revoked
    expect((await client().post("/auth/login", { email, password: PASSWORD })).status).toBe(401);
    expect((await client().post("/auth/login", { email, password: "a-brand-new-password" })).status).toBe(200);
    expect((await client().post("/auth/reset", { token, password: "yet-another-password" })).status).toBe(422);
  });
});

describe("request protections", () => {
  it("blocks state-changing requests without an allowed Origin (CSRF)", async () => {
    const res = await request(app).post("/api/v1/auth/login").set("Origin", "https://evil.example").send({ email: "a@b.co", password: "x" });
    expect(res.status).toBe(403);
    const none = await request(app).post("/api/v1/auth/login").send({ email: "a@b.co", password: "x" });
    expect(none.status).toBe(403);
  });

  it("returns 401 for /me without a session and a structured 404 for unknown routes", async () => {
    expect((await client().get("/me")).status).toBe(401);
    const nf = await client().get("/does-not-exist");
    expect(nf.status).toBe(404);
    expect(nf.body).toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("optional phone (found by e2e)", () => {
  it("an empty phone box means no phone, not an invalid one", async () => {
    await resetRateLimits();
    const res = await client().post("/auth/register", { name: "No Phone", email: uniqueEmail("nophone"), password: PASSWORD, phone: "" });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: res.body.id } })).phone).toBeNull();
    const bad = await client().post("/auth/register", { name: "Bad Phone", email: uniqueEmail("badphone"), password: PASSWORD, phone: "12345" });
    expect(bad.status).toBe(422);
  });
});
