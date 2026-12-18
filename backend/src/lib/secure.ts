// Field encryption for sensitive values (delivery addresses) and derived secrets.
// Keys are derived from SESSION_SECRET with HKDF so each purpose gets its own key.
// Production should set a dedicated secret per purpose; see docs/architecture.md.
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { env } from "./env";

export const deriveKey = (purpose: string) =>
  Buffer.from(hkdfSync("sha256", env.SESSION_SECRET, "rentsathi", purpose, 32));

const ADDRESS_KEY = deriveKey("address-encryption:v1");

/** AES-256-GCM. Output: "v1.<iv>.<tag>.<ciphertext>" in base64url. */
export function encryptJson(value: unknown): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", ADDRESS_KEY, iv);
  const data = Buffer.concat([c.update(JSON.stringify(value), "utf8"), c.final()]);
  return ["v1", iv.toString("base64url"), c.getAuthTag().toString("base64url"), data.toString("base64url")].join(".");
}

export function decryptJson<T>(blob: string | null): T | null {
  if (!blob) return null;
  const [v, iv, tag, data] = blob.split(".");
  if (v !== "v1" || !iv || !tag || !data) throw new Error("Unknown ciphertext format");
  const d = createDecipheriv("aes-256-gcm", ADDRESS_KEY, Buffer.from(iv, "base64url"));
  d.setAuthTag(Buffer.from(tag, "base64url"));
  return JSON.parse(Buffer.concat([d.update(Buffer.from(data, "base64url")), d.final()]).toString("utf8")) as T;
}
