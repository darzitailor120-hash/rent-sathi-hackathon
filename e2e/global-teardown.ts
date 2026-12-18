// `next dev` with NEXT_DIST_DIR rewrites next-env.d.ts to point at .next-e2e and adds slot folders to tsconfig.json; undo both.
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

export default function teardown() {
  for (const app of ["userapp"]) {
    const file = resolve(__dirname, "..", app, "next-env.d.ts");
    const text = readFileSync(file, "utf8");
    if (/\.next-e2e(-\d)?\//.test(text)) writeFileSync(file, text.replace(/\.next-e2e(-\d)?\//g, ".next/"));
    const config = resolve(__dirname, "..", app, "tsconfig.json");
    const before = readFileSync(config, "utf8");
    const after = before.replace(/\s*"\.next-e2e-\d\/types\/\*\*\/\*\.ts",/g, "").replace(/,\s*"\.next-e2e-\d\/types\/\*\*\/\*\.ts"/g, "");
    if (after !== before) writeFileSync(config, after);
  }
}
