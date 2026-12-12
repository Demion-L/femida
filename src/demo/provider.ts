/**
 * DEMO provider. NOT an LLM: a deterministic rule engine that reads the same fenced package data a real model would get
 * and answers in the same JSON protocol, so the whole pipeline (prompt -> parse -> FEMIDA validation -> review -> finalizer)
 * runs offline. Models are named `demo/rule-primary-v1` and `demo/rule-reviewer-v1`; reports show provider "demo".
 * It judges ONLY through verifier observations linked to criteria; everything else is insufficient_evidence.
 */
import { declaredIdentity } from "../llm/identity.js";
import type { CompleteArgs, CompleteResult, LlmProvider } from "../llm/types.js";
import type { ModelIdentity } from "../contracts/index.js";

export const DEMO_PROVIDER_ID = "demo";
export const DEMO_PRIMARY = "rule-primary-v1";
export const DEMO_REVIEWER = "rule-reviewer-v1";

interface Crit { id: string; category: string; applicable: boolean; linkedChecks?: string[] }
interface Obs { id: string; check: string; status: string; rationale: string }
interface Materials { mode: string; criteria: Crit[]; verifierObservations: Obs[]; primaryVerdicts?: Array<{ criterionId: string; conclusion: string }> }

function materials(user: string): Materials {
  const m = /<<<FEMIDA_PACKAGE_DATA_BEGIN (\w+)>>>\n([\s\S]*?)\n<<<FEMIDA_PACKAGE_DATA_END \1>>>/.exec(user);
  if (!m) throw new Error("demo provider: no package data block in prompt");
  return JSON.parse(m[2]!) as Materials;
}

function judge(m: Materials, c: Crit): { conclusion: string; rationale: string; refs: string[]; missing: string[] } {
  if (m.mode === "pre_execution") {
    return { conclusion: "insufficient_evidence", rationale: "pre_execution: only a plan exists; no executed result can be judged or confirmed.", refs: [],
      missing: ["an executed result and its independent verification"] };
  }
  const obs = (c.linkedChecks ?? []).map((k) => m.verifierObservations.find((o) => o.check === k)).filter((o): o is Obs => !!o);
  if (obs.length === 0) return { conclusion: "insufficient_evidence", rationale: "no independent observation is linked to this criterion.", refs: [], missing: ["independent verification linked to this criterion"] };
  const defects = obs.filter((o) => o.status === "defect_found");
  if (defects.length) return { conclusion: "fail", rationale: `independent verifier found defect(s): ${defects.map((o) => `${o.check}: ${o.rationale}`).join(" | ")}`.slice(0, 3900), refs: defects.map((o) => o.id), missing: [] };
  const notOk = obs.filter((o) => o.status !== "confirmed_ok");
  if (notOk.length || obs.length < (c.linkedChecks ?? []).length) {
    const gaps = (c.linkedChecks ?? []).filter((k) => !obs.some((o) => o.check === k && o.status === "confirmed_ok"));
    return { conclusion: "insufficient_evidence", rationale: `linked checks not confirmed: ${gaps.join(", ")}.`, refs: obs.map((o) => o.id), missing: gaps.map((k) => `a confirmed_ok result of check ${k} (supply the artifacts it needs)`) };
  }
  return { conclusion: "pass", rationale: `all linked checks confirmed_ok: ${obs.map((o) => o.check).join(", ")}.`, refs: obs.map((o) => o.id), missing: [] };
}

export function createDemoProvider(): LlmProvider {
  return {
    id: DEMO_PROVIDER_ID,
    async complete(a: CompleteArgs): Promise<CompleteResult> {
      const m = materials(a.user);
      const applicable = m.criteria.filter((c) => c.applicable);
      if (a.model === DEMO_PRIMARY) {
        const verdicts = applicable.map((c) => { const j = judge(m, c); return { criterionId: c.id, conclusion: j.conclusion, rationale: j.rationale, evidenceRefs: j.refs, missingEvidence: j.missing }; });
        return { text: JSON.stringify({ verdicts }), reportedModel: a.model };
      }
      if (a.model === DEMO_REVIEWER) {
        const adjustments: unknown[] = [];
        for (const pv of m.primaryVerdicts ?? []) {
          const c = applicable.find((x) => x.id === pv.criterionId);
          if (!c) continue;
          const j = judge(m, c);
          if (j.conclusion !== pv.conclusion) {
            adjustments.push({ criterionId: c.id, kind: j.conclusion === "fail" ? "missed_violation" : j.conclusion === "insufficient_evidence" ? "insufficient_evidence" : "error_correction",
              originalConclusion: pv.conclusion, proposedConclusion: j.conclusion, rationale: j.rationale, evidenceRefs: j.refs, missingEvidence: j.missing });
          }
        }
        return { text: JSON.stringify({ decision: adjustments.length ? "adjust" : "confirm", summary: adjustments.length ? "Re-derived verdicts from observations; differences proposed." : "Re-derived every verdict from the independent observations; all agree.", adjustments }), reportedModel: a.model };
      }
      throw new Error(`demo provider has no model '${a.model}' (use ${DEMO_PRIMARY} / ${DEMO_REVIEWER})`);
    },
    async identify(model: string): Promise<ModelIdentity> { return declaredIdentity(DEMO_PROVIDER_ID, model); },
  };
}
