// Production bundle for the API and the worker: one ESM file each, with @rentsathi/shared compiled in
// (it ships as TypeScript) and every npm package left external (Prisma, argon2 and sharp have native parts).
import { build } from "esbuild";
import { readFileSync, rmSync } from "node:fs";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url)));
const external = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).filter((d) => d !== "@rentsathi/shared");

rmSync("dist", { recursive: true, force: true });

await build({
  entryPoints: ["src/server.ts", "src/worker.ts"],
  outdir: "dist",
  bundle: true,
  platform: "node",
  target: "node22",
  format: "esm",
  sourcemap: true,
  external: [...external, "@prisma/client", ".prisma/client"],
  logLevel: "info",
});
