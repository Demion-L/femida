import { spawn } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { FemidaError } from "../../contracts/index.js";
import type { LogicBundle } from "../bundle.js";
import { parseObservations } from "./parse.js";
import type { Runner, RunnerInput, RunnerOutput } from "./types.js";

export interface LocalRunnerOptions {
  timeoutMs?: number;
  maxOldSpaceMb?: number;
  maxOutputBytes?: number;
  /** Use Node's permission model (fs read restricted to the work dir, no child processes/workers). Default true. */
  permissionModel?: boolean;
}

/**
 * Executes trusted FEMIDA logic in a separate node process (cwd = fresh temp dir, JSON over stdio).
 * This is process separation with time/memory/output limits. It is NOT a sandbox and gives no isolation guarantees
 * against hostile code; no package-supplied code is ever executed.
 */
export function createLocalRunner(opts: LocalRunnerOptions = {}): Runner {
  const timeoutMs = opts.timeoutMs ?? 60_000;
  const maxOldSpaceMb = opts.maxOldSpaceMb ?? 1024;
  const maxOutputBytes = opts.maxOutputBytes ?? 8 * 1024 * 1024;
  const permissionModel = opts.permissionModel ?? true;
  return {
    kind: "local",
    async run(bundle: LogicBundle, input: RunnerInput): Promise<RunnerOutput> {
      const dir = await mkdtemp(join(tmpdir(), "femida-verifier-"));
      try {
        await materializeBundle(dir, bundle);
        const args = [`--max-old-space-size=${maxOldSpaceMb}`];
        if (permissionModel) args.push("--permission", `--allow-fs-read=${dir}`);
        args.push(join(dir, bundle.entry));
        const stdout = await runNode(args, JSON.stringify(input), dir, timeoutMs, maxOutputBytes);
        return {
          observations: parseObservations(stdout, "local runner"),
          conditions: {
            kind: "local-child-process", sandbox: false,
            note: "Trusted FEMIDA logic in a separate node process with limits; NOT a sandbox. No package code is executed.",
            timeoutMs, maxOldSpaceMb, maxOutputBytes, nodePermissionModel: permissionModel, node: process.version,
          },
        };
      } finally {
        await rm(dir, { recursive: true, force: true }).catch(() => undefined);
      }
    },
  };
}

export async function materializeBundle(dir: string, bundle: LogicBundle): Promise<void> {
  await writeFile(join(dir, "package.json"), '{"type":"module"}');
  for (const [rel, src] of Object.entries(bundle.files)) {
    const p = join(dir, rel);
    await mkdir(dirname(p), { recursive: true });
    await writeFile(p, src);
  }
}

/** Runs node with args, feeds stdin, enforces timeout and stdout cap. Exported for the fake sandbox provider. */
export function runNode(args: string[], stdin: string, cwd: string, timeoutMs: number, maxOutputBytes: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { cwd, stdio: ["pipe", "pipe", "pipe"], env: { PATH: process.env.PATH ?? "" } });
    const out: Buffer[] = [];
    let outBytes = 0, errBytes = 0;
    const err: Buffer[] = [];
    let settled = false;
    const done = (fn: () => void) => { if (!settled) { settled = true; clearTimeout(timer); fn(); } };
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      done(() => reject(new FemidaError("verifier_failed", `local runner: timed out after ${timeoutMs}ms`, false)));
    }, timeoutMs);
    child.stdout.on("data", (c: Buffer) => {
      outBytes += c.length;
      if (outBytes > maxOutputBytes) {
        child.kill("SIGKILL");
        done(() => reject(new FemidaError("verifier_failed", `local runner: output exceeded ${maxOutputBytes} bytes`)));
        return;
      }
      out.push(c);
    });
    child.stderr.on("data", (c: Buffer) => { if (errBytes < 8192) { err.push(c); errBytes += c.length; } });
    child.on("error", (e) => done(() => reject(new FemidaError("verifier_failed", `local runner: spawn failed: ${e.message}`))));
    child.on("close", (code, signal) => {
      done(() => {
        if (code === 0) resolve(Buffer.concat(out).toString("utf8"));
        else { if (process.env.FEMIDA_DEBUG) console.error("verifier child stderr:", Buffer.concat(err).toString("utf8").slice(0, 1000)); reject(new FemidaError("verifier_failed", `local runner: child exited code=${code} signal=${signal} (details withheld; see server log)`)); }
      });
    });
    child.stdin.on("error", () => undefined);
    child.stdin.end(stdin);
  });
}
