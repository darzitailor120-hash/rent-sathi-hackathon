import request from "supertest";
import { createApp } from "../src/app";
import { prisma } from "../src/lib/db";
import { listMail } from "../src/lib/mailer";

export const ORIGIN = "http://localhost:3000";
export const app = createApp();

/** A browser-like client: keeps cookies and sends the allowed Origin on every request. */
export function client() {
  const agent = request.agent(app);
  return {
    agent,
    get: (p: string) => agent.get(`/api/v1${p}`).set("Origin", ORIGIN),
    post: (p: string, body?: object) => agent.post(`/api/v1${p}`).set("Origin", ORIGIN).send(body ?? {}),
    patch: (p: string, body?: object) => agent.patch(`/api/v1${p}`).set("Origin", ORIGIN).send(body ?? {}),
    del: (p: string) => agent.delete(`/api/v1${p}`).set("Origin", ORIGIN),
  };
}

let n = 0;
export const uniqueEmail = (tag = "user") => `${tag}.${Date.now()}.${n++}@example.test`;
export const PASSWORD = "correct-horse-battery";

export async function register(tag = "user") {
  const c = client();
  const email = uniqueEmail(tag);
  const res = await c.post("/auth/register", { name: "Test User", email, password: PASSWORD });
  if (res.status !== 201) throw new Error(`register failed: ${res.status} ${JSON.stringify(res.body)}`);
  return { c, email, id: res.body.id as string };
}

/** Pulls the latest token for an address out of the dev mailbox. */
export async function tokenFromMail(email: string, kind: "reset") {
  const mails = await listMail(200);
  const mail = mails.find((m) => m.to === email && m.text.includes(`/auth/${kind}?token=`));
  const token = mail?.text.match(/token=([\w-]+)/)?.[1];
  if (!token) throw new Error(`no ${kind} mail for ${email}`);
  return token;
}

export const resetRateLimits = () => prisma.$executeRaw`TRUNCATE rate_limit_buckets`;
