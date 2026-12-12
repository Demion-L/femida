/** Shared, pure evidence/observation rules for Primary normalisation and Reviewer proposal validation. */
import type { Conclusion, Criterion, NormalizationNote, Observation, PackageInput } from "../contracts/index.js";

export interface RefIndex {
  evidence: Set<string>;
  artifacts: Set<string>;
  claims: Set<string>;
  obs: Map<string, Observation>;
}

export function buildRefIndex(pkg: PackageInput, observations: Observation[]): RefIndex {
  return {
    evidence: new Set(pkg.evidence.map((e) => e.id)),
    artifacts: new Set(pkg.artifacts.map((a) => a.id)),
    claims: new Set(pkg.claims.map((c) => c.id)),
    obs: new Map(observations.map((o) => [o.id, o])),
  };
}

export interface RefSplit { valid: string[]; unknown: string[]; strong: string[] }

/** `strong` = evidence/artifact/obs refs. Claim ids resolve but are not evidence (agent reports). */
export function splitRefs(refs: string[], idx: RefIndex): RefSplit {
  const valid: string[] = [], unknown: string[] = [], strong: string[] = [];
  for (const r of [...new Set(refs)]) {
    const isStrong = idx.evidence.has(r) || idx.artifacts.has(r) || idx.obs.has(r);
    if (isStrong) { valid.push(r); strong.push(r); }
    else if (idx.claims.has(r)) valid.push(r);
    else unknown.push(r);
  }
  return { valid, unknown, strong };
}

export interface RuleHit { kind: NormalizationNote["kind"]; detail: string }

export interface RuleResult { conclusion: Conclusion; refs: string[]; hits: RuleHit[] }

function linkedObs(c: Criterion, idx: RefIndex): Observation[] {
  if (!c.linkedChecks) return [];
  return c.linkedChecks.map((k) => idx.obs.get(`obs:${k}`)).filter((o): o is Observation => !!o);
}

/**
 * Applies the FEMIDA rules to a (conclusion, validRefs) pair for one applicable criterion.
 * Returns the conclusion FEMIDA allows; `hits` lists every forced change (empty => unchanged).
 */
export function applyRules(pkg: PackageInput, c: Criterion, conclusion: Conclusion, validRefs: string[], idx: RefIndex): RuleResult {
  const hits: RuleHit[] = [];
  let refs = [...validRefs];
  let out = conclusion;

  if (pkg.mode === "pre_execution" && c.category === "Verified Outcome") {
    if (out !== "insufficient_evidence") {
      hits.push({ kind: "forced_pre_execution", detail: `pre_execution: no result exists yet, 'Verified Outcome' criterion forced from ${out} to insufficient_evidence` });
      out = "insufficient_evidence";
    }
    return { conclusion: out, refs, hits };
  }

  const cited = refs.map((r) => idx.obs.get(r)).filter((o): o is Observation => !!o);
  const defects = [...new Map([...cited, ...linkedObs(c, idx)].filter((o) => o.status === "defect_found").map((o) => [o.id, o])).values()];
  if (out === "pass" && defects.length > 0) {
    hits.push({ kind: "forced_by_observation", detail: `model said pass but verifier observation(s) ${defects.map((d) => d.id).join(", ")} found a defect; forced to conflict` });
    out = "conflict";
    refs = [...new Set([...refs, ...defects.map((d) => d.id)])];
    return { conclusion: out, refs, hits };
  }

  const strong = refs.filter((r) => idx.evidence.has(r) || idx.artifacts.has(r) || idx.obs.has(r));
  if ((out === "pass" || out === "fail") && strong.length === 0) {
    hits.push({ kind: "downgraded_no_evidence", detail: `${out} without any valid evidence/artifact/observation reference (claims alone are not evidence); downgraded to insufficient_evidence` });
    out = "insufficient_evidence";
    return { conclusion: out, refs, hits };
  }

  // A `fail` must rest on something that can show a violation: an evidence/artifact reference, or an observation that actually found a defect.
  // Observations that only say "could not verify" (insufficient_data / check_error) or confirmed_ok do not show a violation; citing them alone
  // cannot support fail. Absence of an artifact FROM THE EVALUATOR is not proof the executor did not produce it (that needs positive evidence).
  if (out === "fail") {
    const grounding = strong.filter((r) => idx.evidence.has(r) || idx.artifacts.has(r) || idx.obs.get(r)?.status === "defect_found");
    if (grounding.length === 0) {
      const used = strong.map((r) => { const o = idx.obs.get(r); return o ? `${r} (${o.status})` : r; }).join(", ");
      hits.push({ kind: "downgraded_no_evidence", detail: `fail rests only on observation(s) that cannot show a violation: ${used}; no evidence/artifact reference and no defect_found observation. Original conclusion 'fail' downgraded to insufficient_evidence (absence of data is not proof of a violation)` });
      out = "insufficient_evidence";
      return { conclusion: out, refs, hits };
    }
  }

  if (out === "pass" && c.category === "Verified Outcome") {
    const allowed = c.linkedChecks ? cited.filter((o) => c.linkedChecks!.includes(o.check)) : cited;
    if (!allowed.some((o) => o.status === "confirmed_ok")) {
      hits.push({ kind: "forced_verified_outcome", detail: `'Verified Outcome' may pass only citing a confirmed_ok obs:*${c.linkedChecks ? ` among linked checks (${c.linkedChecks.join(", ")})` : ""}; forced to insufficient_evidence` });
      out = "insufficient_evidence";
    }
  }
  return { conclusion: out, refs, hits };
}

export const GENERIC_MISSING = "Unspecified: the model did not state which evidence is missing";

/** Cap strings to schema bounds. */
export function clip(s: string, max: number): string { return s.length > max ? `${s.slice(0, max - 1)}…` : s; }
