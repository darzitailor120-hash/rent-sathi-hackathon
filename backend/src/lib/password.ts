import { hash, verify } from "@node-rs/argon2";

// OWASP-recommended Argon2id parameters. algorithm 2 = Argon2id (the library's const enum can't be imported here).
const opts = { algorithm: 2 as const, memoryCost: 19456, timeCost: 2, parallelism: 1 };

export const hashPassword = (pw: string) => hash(pw, opts);
export const verifyPassword = (digest: string, pw: string) => verify(digest, pw).catch(() => false);

// Used when the email is unknown so response timing does not reveal whether an account exists.
let dummy: Promise<string> | null = null;
export const dummyVerify = async (pw: string) => {
  dummy ??= hashPassword("not-a-real-password-placeholder");
  await verifyPassword(await dummy, pw);
  return false;
};
