/**
 * Independent Reviewer. ONE pass: input is the frozen package materials + the Primary's VALIDATED result; output is a single
 * adjustment package. The interfaces make a second round or a reply to the Primary impossible: review() takes no
 * conversation state, returns no message for the Primary, and is called at most once per run by the orchestrator
 * (review_already_done is enforced by core). The Reviewer cannot alter criteria, materials or the agent's result: it
 * only returns proposals, which validateReview() filters and which core applies.
 */
import { ReviewRawSchema, type ReviewerInput, type ReviewResult, type ReviewerService } from "../contracts/index.js";
import { callWithRetries, OutputInvalid } from "./call.js";
import { assertIndependent, reportedIdentity } from "./identity.js";
import { extractJson } from "./parse.js";
import { REVIEW_JSON_SCHEMA, reviewerPrompt } from "./prompt.js";
import type { LlmDeps } from "./types.js";
import { validateReview } from "./validate-review.js";

export function createReviewer(deps: LlmDeps): ReviewerService {
  return {
    async review(input: ReviewerInput, cfg): Promise<ReviewResult> {
      const pkg = input.pkg.content;
      const provider = deps.providers.get(cfg.provider);
      const declared = await provider.identify(cfg.model);
      // Independence is checked BEFORE any model call.
      const caveats = assertIndependent(input.primary.model, declared);

      const { system, user } = reviewerPrompt(pkg, input.observations, input.primary);
      const out = await callWithRetries({
        provider, model: cfg.model, system, user, jsonSchema: REVIEW_JSON_SCHEMA as unknown as Record<string, unknown>, deps,
        parse: (text) => {
          let json: unknown;
          try { json = extractJson(text); } catch (e) { throw new OutputInvalid((e as Error).message); }
          const r = ReviewRawSchema.safeParse(json);
          if (!r.success) throw new OutputInvalid(`schema: ${r.error.issues.slice(0, 3).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
          return r.data;
        },
      });
      const identity = reportedIdentity(cfg.provider, cfg.model, out.reportedModel, declared);
      // The provider may reveal (post-call) that the model is the Primary's model; then the review is unusable.
      assertIndependent(input.primary.model, identity);

      const v = validateReview({ pkg, observations: input.observations, raw: out.value, primaryVerdicts: input.primary.verdicts });
      return {
        model: identity, rawResponse: out.text,
        decision: v.decision, summary: v.summary, accepted: v.accepted, rejected: v.rejected,
        normalization: [...caveats.map((c) => ({ kind: "other" as const, detail: c })), ...v.normalization],
        attempts: out.attempts,
      };
    },
  };
}
