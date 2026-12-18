// Recreates the e2e database from scratch: drop, create, migrate. Only ever touches a database named *_e2e.
import { PrismaClient } from "@prisma/client";
import { execSync } from "node:child_process";
import { resolve } from "node:path";

const url = process.env.E2E_DATABASE_URL;
if (!url) throw new Error("E2E_DATABASE_URL is not set");
const target = new URL(url);
const name = target.pathname.slice(1);
if (!/^[a-z0-9_]+_e2e$/.test(name)) throw new Error(`Refusing to recreate "${name}": the e2e database name must end in _e2e`);

// Connect to the server's default database to drop and create the e2e one.
const admin = new URL(url);
admin.pathname = "/postgres";
const prisma = new PrismaClient({ datasources: { db: { url: admin.toString() } } });
await prisma.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
await prisma.$executeRawUnsafe(`CREATE DATABASE "${name}"`);
await prisma.$disconnect();

execSync("npx prisma migrate deploy", { cwd: resolve(import.meta.dirname, ".."), env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
console.log(`e2e database ${name} recreated and migrated`);
