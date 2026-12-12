import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { LogicBundle } from "../../src/verifier/bundle.js";
import { materializeBundle, runNode } from "../../src/verifier/runners/local.js";
import type { SandboxProvider, SandboxRunInput, SandboxRunResult } from "../../src/verifier/runners/sandcovery.js";
import { runChecks } from "../../src/verifier/logic.js";
import type { ArtifactInput } from "../../src/verifier/checks/types.js";
import type { Observation } from "../../src/contracts/index.js";

/** Test double: "sandbox" that really runs the shipped bundle in a child process. */
export class FakeSandboxProvider implements SandboxProvider {
  readonly name = "fake-sandbox";
  calls: string[] = [];
  constructor(private opts: { available?: { ok: boolean; reason?: string }; cleanup?: { succeeded: boolean; detail: string } | "throw"; runFails?: boolean } = {}) {}
  async available() { this.calls.push("available"); return this.opts.available ?? { ok: true }; }
  async run(bundle: LogicBundle, input: SandboxRunInput): Promise<SandboxRunResult> {
    this.calls.push("run");
    if (this.opts.runFails) throw new Error("sandbox crashed");
    const dir = await mkdtemp(join(tmpdir(), "femida-fake-sbx-"));
    try {
      await materializeBundle(dir, bundle);
      const stdout = await runNode([join(dir, bundle.entry)], input.stdin, dir, 60_000, 8_000_000);
      return { stdout, exitCode: 0 };
    } finally { await rm(dir, { recursive: true, force: true }); }
  }
  async cleanup() {
    this.calls.push("cleanup");
    if (this.opts.cleanup === "throw") throw new Error("cleanup exploded");
    return this.opts.cleanup ?? { succeeded: true, detail: "fake sandbox destroyed" };
  }
}

export const art = (id: string, content: string, format: "csv" | "json" = "csv"): ArtifactInput => ({ id, format, content });

export function check(src?: ArtifactInput, cleaned?: ArtifactInput, extra: { aggregates?: ArtifactInput; rejected?: ArtifactInput } = {}) {
  const obs = runChecks({ scenario: "orders_cleanup_v1", sourceArtifactId: "s", cleanedArtifactId: "c" },
    { source: src, cleaned, aggregates: extra.aggregates, rejected: extra.rejected });
  return Object.fromEntries(obs.map((o) => [o.check, o])) as Record<Observation["check"], (typeof obs)[number]>;
}
