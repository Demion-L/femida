import { type ModelIdentity } from "../contracts/index.js";
import { declaredIdentity } from "./identity.js";
import type { CompleteArgs, CompleteResult, LlmProvider } from "./types.js";

export type FakeStep = string | CompleteResult | Error | ((call: CompleteArgs, index: number) => string | CompleteResult);

export interface FakeProviderOptions {
  id?: string;
  /** Scripted responses, consumed one per complete() call, in order. */
  script?: FakeStep[];
  /** Custom identities per model name; default is declaredIdentity. */
  identities?: Record<string, ModelIdentity>;
}

/** Deterministic provider for tests: scripted responses, every call recorded. Never invents output. */
export class FakeProvider implements LlmProvider {
  readonly id: string;
  readonly calls: CompleteArgs[] = [];
  private script: FakeStep[];
  private identities: Record<string, ModelIdentity>;

  constructor(opts: FakeProviderOptions = {}) {
    this.id = opts.id ?? "fake";
    this.script = [...(opts.script ?? [])];
    this.identities = opts.identities ?? {};
  }

  push(...steps: FakeStep[]): void { this.script.push(...steps); }

  async complete(args: CompleteArgs): Promise<CompleteResult> {
    const index = this.calls.length;
    this.calls.push(args);
    const step = this.script[index];
    if (step === undefined) throw new Error(`FakeProvider(${this.id}): script exhausted at call #${index + 1}`);
    if (step instanceof Error) throw step;
    const v = typeof step === "function" ? step(args, index) : step;
    return typeof v === "string" ? { text: v } : v;
  }

  async identify(model: string): Promise<ModelIdentity> {
    return this.identities[model] ?? declaredIdentity(this.id, model);
  }
}
