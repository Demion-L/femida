import { FemidaError, PrimaryRawSchema, type EvaluatorInput, type PrimaryResult, type PrimaryService } from "../contracts/index.js";
import { callWithRetries, OutputInvalid } from "./call.js";
import { reportedIdentity } from "./identity.js";
import { extractJson } from "./parse.js";
import { PRIMARY_JSON_SCHEMA, primaryPrompt } from "./prompt.js";
import type { LlmDeps } from "./types.js";
import { detectCategoryFields, validatePrimary } from "./validate-primary.js";

export function createPrimary(deps: LlmDeps): PrimaryService {
  return {
    async evaluate(input: EvaluatorInput, cfg): Promise<PrimaryResult> {
      const pkg = input.pkg.content;
      if (!pkg.criteria.some((c) => c.applicable)) throw new FemidaError("package_invalid", "no applicable criteria to evaluate", false);
      const provider = deps.providers.get(cfg.provider);
      const declared = await provider.identify(cfg.model);
      const { system, user } = primaryPrompt(pkg, input.observations);
      const out = await callWithRetries({
        provider, model: cfg.model, system, user, jsonSchema: PRIMARY_JSON_SCHEMA as unknown as Record<string, unknown>, deps,
        parse: (text) => {
          let json: unknown;
          try { json = extractJson(text); } catch (e) { throw new OutputInvalid((e as Error).message); }
          const r = PrimaryRawSchema.safeParse(json);
          if (!r.success) throw new OutputInvalid(`schema: ${r.error.issues.slice(0, 3).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
          return { raw: r.data, categoryFieldFor: detectCategoryFields(json) };
        },
      });
      const v = validatePrimary({ pkg, observations: input.observations, raw: out.value.raw, categoryFieldFor: out.value.categoryFieldFor });
      return {
        model: reportedIdentity(cfg.provider, cfg.model, out.reportedModel, declared),
        rawResponse: out.text,
        verdicts: v.verdicts, notApplicable: v.notApplicable, normalization: v.normalization,
        attempts: out.attempts,
      };
    },
  };
}
