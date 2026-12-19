import { z } from "zod";
import { dirname, resolve } from "node:path";
import { existsSync } from "node:fs";

/** The repository root (holds pnpm-workspace.yaml), found from this file whether it runs from src/ or the dist/ bundle. */
function findRepoRoot() {
  if (process.env.RENTSATHI_ROOT) return resolve(process.env.RENTSATHI_ROOT);
  let dir = import.meta.dirname;
  while (!existsSync(resolve(dir, "pnpm-workspace.yaml"))) {
    const up = dirname(dir);
    if (up === dir) return process.cwd();
    dir = up;
  }
  return dir;
}
const repoRoot = findRepoRoot();

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: z.string().url(),
  API_PORT: z.coerce.number().default(4000),
  USERAPP_ORIGIN: z.string().url(),
  // Only for a second web origin. The owner and admin workspace is part of the user app.
  DASHBOARD_ORIGIN: z.string().url().optional(),
  SESSION_SECRET: z.string().min(16),
  GEMINI_API_KEY: z.string().min(1).optional(),
  UPLOAD_DIR: z.string().default("./backend/uploads"),
  MAIL_DIR: z.string().default("./backend/.data/mail"),
  MAIL_FROM: z.string().default("RentSathi <no-reply@rentsathi.local>"),
  // e.g. smtps://user:password@smtp.example.com:465. Unset in development = messages are written to MAIL_DIR.
  SMTP_URL: z.string().url().optional(),
  PAYMENT_PROVIDER: z.enum(["simulator", "live"]).default("simulator"),
  // Monitoring (optional). Errors are POSTed as JSON to this URL (e.g. a Sentry/Slack/incident webhook relay).
  ERROR_WEBHOOK_URL: z.string().url().optional(),
  // Bearer token for GET /health/ops, for uptime monitors that can't sign in. Unset = endpoint disabled.
  OPS_TOKEN: z.string().min(24).optional(),
  // Shown in logs, error reports and the heartbeat, e.g. a git SHA or release tag.
  RELEASE: z.string().default("dev"),
});

const parsed = envSchema.parse(process.env);

export const env = {
  ...parsed,
  UPLOAD_DIR: resolve(repoRoot, parsed.UPLOAD_DIR),
  MAIL_DIR: resolve(repoRoot, parsed.MAIL_DIR),
  allowedOrigins: [parsed.USERAPP_ORIGIN, parsed.DASHBOARD_ORIGIN].filter((o): o is string => !!o),
  isProd: parsed.NODE_ENV === "production",
};

if (env.PAYMENT_PROVIDER === "live") {
  // Only the simulator exists. Refusing here guarantees a simulated payment is never presented as a live one.
  throw new Error("PAYMENT_PROVIDER=live: no live payment adapter is installed (see docs/production-integrations.md)");
}
if (env.isProd && env.PAYMENT_PROVIDER === "simulator") {
  throw new Error("Payment simulator cannot be activated in production");
}
if (env.isProd) {
  // Refuse unsafe production settings at start-up rather than discover them later.
  const problems = [
    parsed.SESSION_SECRET.length < 32 && "SESSION_SECRET must be at least 32 characters",
    ...env.allowedOrigins.filter((o) => !o.startsWith("https://")).map((o) => `Origin ${o} must use https`),
    parsed.DATABASE_URL.includes("rentsathi:rentsathi@") && "DATABASE_URL uses the local demo credentials",
  ].filter(Boolean);
  if (problems.length) throw new Error(`Unsafe production configuration: ${problems.join("; ")}`);
}
