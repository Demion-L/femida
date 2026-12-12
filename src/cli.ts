import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { FemidaClient, FemidaClientError } from "./api/client.js";
import type { RunRecord } from "./contracts/index.js";

/** Exit codes: 0 pass/pass_with_concerns, 1 fail, 2 technical failure, 3 insufficient_evidence/unresolved_conflict. */
export const EXIT = { pass: 0, fail: 1, technical: 2, inconclusive: 3 } as const;

export interface CliIO { out(s: string): void; err(s: string): void }
const stdio: CliIO = { out: (s) => process.stdout.write(s + "\n"), err: (s) => process.stderr.write(s + "\n") };

const USAGE = `FEMIDA CLI  (env: FEMIDA_URL=http://127.0.0.1:8787, FEMIDA_TOKEN)
  submit <package.json>              store a package, print its id
  run <packageId> [--wait] [--key K] start a run (with --wait: poll and exit by verdict)
  status <runId>                     show run state
  report <runId> [--format md|json]  print final report
  list [--packages]                  list runs (or packages)
Exit codes: 0 pass/pass_with_concerns | 1 fail | 2 technical failure | 3 insufficient_evidence/unresolved_conflict`;

export function exitForRun(run: RunRecord): number {
  if (run.state === "failed" || run.error) return EXIT.technical;
  if (run.state !== "completed" || !run.report) return EXIT.technical;
  switch (run.report.overall) {
    case "pass": case "pass_with_concerns": return EXIT.pass;
    case "fail": return EXIT.fail;
    default: return EXIT.inconclusive;
  }
}

function describe(run: RunRecord): string {
  const parts = [`run ${run.runId}`, `package ${run.packageId}`, `state ${run.state}`];
  if (run.report) parts.push(`overall ${run.report.overall}`);
  return parts.join("  ");
}

function parseFlags(args: string[]): { pos: string[]; flags: Record<string, string | true> } {
  const pos: string[] = [];
  const flags: Record<string, string | true> = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i] as string;
    if (a.startsWith("--")) {
      const name = a.slice(2);
      const next = args[i + 1];
      if (["format", "key"].includes(name) && next !== undefined) { flags[name] = next; i++; } else flags[name] = true;
    } else pos.push(a);
  }
  return { pos, flags };
}

export async function runCli(argv: string[], env: Record<string, string | undefined> = process.env, io: CliIO = stdio,
  client?: FemidaClient): Promise<number> {
  const [cmd, ...rest] = argv;
  if (!cmd || cmd === "help" || cmd === "--help") { io.out(USAGE); return cmd ? 0 : EXIT.technical; }
  const c = client ?? new FemidaClient({ baseUrl: env.FEMIDA_URL || "http://127.0.0.1:8787", token: env.FEMIDA_TOKEN });
  const { pos, flags } = parseFlags(rest);
  try {
    switch (cmd) {
      case "submit": {
        if (!pos[0]) { io.err("usage: submit <package.json>"); return EXIT.technical; }
        const input = JSON.parse(await readFile(pos[0], "utf8")) as unknown;
        const stored = await c.submitPackage(input);
        io.out(stored.packageId);
        io.err(`checksum ${stored.checksum}`);
        return 0;
      }
      case "run": {
        if (!pos[0]) { io.err("usage: run <packageId> [--wait]"); return EXIT.technical; }
        const key = typeof flags.key === "string" ? flags.key : undefined;
        let run = await c.startRun(pos[0], key ? { idempotencyKey: key } : {});
        io.out(run.runId);
        if (!flags.wait) return 0;
        run = await c.waitForRun(run.runId, { intervalMs: 500 });
        io.err(describe(run));
        if (run.error) io.err(`technical error [${run.error.code}] at ${run.error.stage}: ${run.error.message}`);
        return exitForRun(run);
      }
      case "status": {
        if (!pos[0]) { io.err("usage: status <runId>"); return EXIT.technical; }
        const run = await c.getRun(pos[0]);
        io.out(describe(run));
        if (run.error) io.err(`technical error [${run.error.code}] at ${run.error.stage}: ${run.error.message}`);
        return run.state === "completed" || run.state === "failed" ? exitForRun(run) : 0;
      }
      case "report": {
        if (!pos[0]) { io.err("usage: report <runId> [--format md|json]"); return EXIT.technical; }
        const fmt = flags.format ?? "md";
        if (fmt !== "md" && fmt !== "json") { io.err("--format must be md or json"); return EXIT.technical; }
        const report = await c.getReport(pos[0]);
        io.out(fmt === "json" ? JSON.stringify(report, null, 2) : await c.getReportMarkdown(pos[0]));
        return report.overall === "pass" || report.overall === "pass_with_concerns" ? 0 : report.overall === "fail" ? 1 : 3;
      }
      case "list": {
        if (flags.packages) {
          for (const p of await c.listPackages()) io.out(`${p.packageId}\t${p.createdAt}\t${p.previousPackageId ?? "-"}\t${p.task.slice(0, 60).replace(/\s+/g, " ")}`);
        } else {
          for (const r of await c.listRuns()) io.out(`${r.runId}\t${r.packageId}\t${r.state}\t${r.report?.overall ?? (r.error ? "error:" + r.error.code : "-")}`);
        }
        return 0;
      }
      default:
        io.err(`unknown command: ${cmd}\n${USAGE}`);
        return EXIT.technical;
    }
  } catch (e) {
    if (e instanceof FemidaClientError) io.err(`error${e.status ? ` (HTTP ${e.status})` : ""} [${e.code}]: ${e.message}`);
    else io.err(`error: ${(e as Error).message}`);
    return EXIT.technical;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runCli(process.argv.slice(2)).then((code) => { process.exitCode = code; });
}
