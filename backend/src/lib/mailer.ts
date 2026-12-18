// Email. With SMTP_URL set, messages go out over SMTP (any provider). Without it, development writes each
// message as JSON into MAIL_DIR, and production refuses to send rather than lose mail silently.
import { mkdir, writeFile, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import nodemailer, { type Transporter } from "nodemailer";
import { env } from "./env";
import { logger } from "./logger";

export interface Mail { to: string; subject: string; text: string; html?: string; attachments?: { filename: string; content: Buffer; contentType: string }[] }

let smtp: Transporter | null = null;

export async function sendMail(mail: Mail) {
  if (env.SMTP_URL) {
    smtp ??= nodemailer.createTransport(env.SMTP_URL);
    await smtp.sendMail({ from: env.MAIL_FROM, ...mail });
    logger.info({ subject: mail.subject }, "mail sent");
    return;
  }
  if (env.isProd) throw new Error("No production mail transport configured (set SMTP_URL)");
  await mkdir(env.MAIL_DIR, { recursive: true });
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const { attachments = [], ...rest } = mail;
  // Attachments are saved next to the message so they can be opened.
  for (const a of attachments) await writeFile(join(env.MAIL_DIR, `${id}-${a.filename}`), a.content);
  const files = attachments.map((a) => ({ filename: a.filename, contentType: a.contentType, sizeBytes: a.content.length, file: `${id}-${a.filename}` }));
  await writeFile(join(env.MAIL_DIR, `${id}.json`), JSON.stringify({ from: env.MAIL_FROM, ...rest, attachments: files, sentAt: new Date() }, null, 2));
  logger.info({ to: mail.to, subject: mail.subject }, "dev mail written");
}

export async function listMail(limit = 20) {
  await mkdir(env.MAIL_DIR, { recursive: true });
  const files = (await readdir(env.MAIL_DIR)).filter((f) => f.endsWith(".json")).sort().reverse().slice(0, limit);
  return Promise.all(files.map(async (f) => JSON.parse(await readFile(join(env.MAIL_DIR, f), "utf8"))));
}
