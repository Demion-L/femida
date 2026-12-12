import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { sha256Hex } from "./lib/sha.js";

/** Logic source files that make up the shipped verifier (relative to src/verifier, without extension). */
export const LOGIC_FILES = [
  "logic", "lib/sha", "lib/csv", "lib/json", "lib/money", "lib/table",
  "checks/types", "checks/model", "checks/preserved", "checks/aggregates", "checks/rejected",
] as const;

export const BUNDLE_VERSION = "orders_cleanup_v1/1";

export interface LogicBundle {
  /** Relative path of the executable entry (reads JSON {request, artifacts} on stdin, writes JSON {observations} on stdout). */
  entry: string;
  /** relative path -> JavaScript (ESM) source. Written next to a package.json {"type":"module"}. */
  files: Record<string, string>;
  /** sha256 over the sorted (path, content) pairs of the shipped files, including the entry. */
  logicHash: string;
}

const MAIN_JS = `import { runChecks } from "./logic.js";
const chunks = [];
process.stdin.on("data", (c) => chunks.push(c));
process.stdin.on("end", () => {
  try {
    const input = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    const observations = runChecks(input.request, input.artifacts);
    process.stdout.write(JSON.stringify({ observations }));
  } catch (e) {
    process.stderr.write(String((e && e.stack) || e));
    process.exitCode = 2;
  }
});
`;

let cached: LogicBundle | undefined;

/** Builds the bundle from the verifier sources actually on disk (.ts under tsx/vitest, .js under dist). */
export function buildLogicBundle(): LogicBundle {
  if (cached) return cached;
  const here = dirname(fileURLToPath(import.meta.url));
  const isTs = import.meta.url.endsWith(".ts");
  const files: Record<string, string> = {};
  for (const f of LOGIC_FILES) {
    const src = readFileSync(join(here, `${f}.${isTs ? "ts" : "js"}`), "utf8");
    files[`${f}.js`] = isTs ? stripTypeScriptTypes(src, { mode: "strip" }) : src;
  }
  files["main.js"] = MAIN_JS;
  const hash = sha256Hex(JSON.stringify(Object.keys(files).sort().map((k) => [k, files[k]])));
  cached = { entry: "main.js", files, logicHash: hash };
  return cached;
}
