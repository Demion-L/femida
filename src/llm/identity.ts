/**
 * Model identity and independence.
 *
 * canonicalId is established, strongest first, by: provider_reported (name in the API response) /
 * digest (ollama) / alias_table (known aliases and dated snapshots collapse to one id) / declared_only.
 * Independence is decided only on canonicalIds and families; declared_only identities are never
 * treated as proof of distinctness beyond "the declared strings differ", and that is reported.
 */
import { FemidaError, type ModelIdentity } from "../contracts/index.js";

export interface AliasRule {
  /** Matched against the lower-cased model name (an optional `vendor/` prefix is stripped first). */
  pattern: RegExp;
  /** Provider-neutral canonical id derived from the match. */
  canonical: (m: RegExpMatchArray) => string;
  family: string;
}

const ALIAS_RULES: AliasRule[] = [
  // claude-sonnet-4-5, claude-sonnet-4-5-20250929, claude-sonnet-4-5-latest, claude-opus-4-1-20250805 ...
  { pattern: /^claude-(opus|sonnet|haiku)-(\d+(?:[-.]\d{1,2})?)(?:-\d{8})?(?:-latest)?$/,
    canonical: (m) => `claude-${m[1]}-${m[2]!.replace(".", "-")}`, family: "claude" },
  // claude-3-5-sonnet-20241022, claude-3-5-sonnet-latest, claude-3-opus-latest
  { pattern: /^claude-(\d+(?:[-.]\d{1,2})?)-(opus|sonnet|haiku)(?:-\d{8})?(?:-latest)?$/,
    canonical: (m) => `claude-${m[1]!.replace(".", "-")}-${m[2]}`, family: "claude" },
  // gpt-4o, gpt-4o-2024-08-06, gpt-4.1-mini-2025-04-14, gpt-5-latest
  { pattern: /^(gpt-[a-z0-9.]+(?:-(?:mini|nano|turbo|pro))?)(?:-\d{4}-\d{2}-\d{2})?(?:-latest)?$/,
    canonical: (m) => m[1]!, family: "gpt" },
  { pattern: /^(gemini-[0-9.]+-(?:pro|flash|flash-lite))(?:-\d{3}|-latest|-preview[-0-9a-z]*)?$/,
    canonical: (m) => m[1]!, family: "gemini" },
];

/** Extend the alias table (e.g. from configuration). Rules registered later are consulted first. */
export function registerAlias(rule: AliasRule): void {
  ALIAS_RULES.unshift(rule);
}

/** Model families by name, used only for the family part of the independence check. */
const FAMILY_PATTERNS: Array<[RegExp, string]> = [
  [/claude/, "claude"], [/^(gpt|o\d|chatgpt)/, "gpt"], [/gemini|gemma/, "gemini"], [/qwen/, "qwen"],
  [/llama/, "llama"], [/mistral|mixtral/, "mistral"], [/deepseek/, "deepseek"], [/phi\d?/, "phi"],
];

export function registerFamily(pattern: RegExp, family: string): void {
  FAMILY_PATTERNS.unshift([pattern, family]);
}

function bareName(model: string): string {
  const n = model.trim().toLowerCase();
  const slash = n.lastIndexOf("/");
  return slash >= 0 ? n.slice(slash + 1) : n;
}

export function lookupAlias(model: string): { canonical: string; family: string } | null {
  const n = bareName(model);
  for (const r of ALIAS_RULES) {
    const m = n.match(r.pattern);
    if (m) return { canonical: r.canonical(m), family: r.family };
  }
  return null;
}

export function familyOfName(model: string): string | null {
  const n = bareName(model);
  const a = lookupAlias(n);
  if (a) return a.family;
  for (const [re, fam] of FAMILY_PATTERNS) if (re.test(n)) return fam;
  return null;
}

/** Identity known without calling the provider: alias table hit or declared_only. */
export function declaredIdentity(provider: string, model: string): ModelIdentity {
  const a = lookupAlias(model);
  if (a) return { provider, model, canonicalId: a.canonical, identityBasis: "alias_table" };
  return { provider, model, canonicalId: `${provider}:${model.trim().toLowerCase()}`, identityBasis: "declared_only" };
}

/** Identity upgraded with the model name the provider API reported for a call. */
export function reportedIdentity(provider: string, requested: string, reported: string | undefined, declared: ModelIdentity): ModelIdentity {
  if (!reported || declared.identityBasis === "digest") return declared;
  const a = lookupAlias(reported);
  return { provider, model: requested, canonicalId: a ? a.canonical : `${provider}:${reported.trim().toLowerCase()}`, identityBasis: "provider_reported" };
}

export function digestIdentity(provider: string, model: string, digest: string): ModelIdentity {
  return { provider, model, canonicalId: `digest:${digest.replace(/^sha256:/, "").toLowerCase()}`, identityBasis: "digest" };
}

export interface IndependenceVerdict {
  independent: boolean;
  /** Why not independent (non-empty iff independent=false). */
  reasons: string[];
  /** Honest caveats when independent=true (weak identity basis, same family...). */
  caveats: string[];
}

export function checkIndependence(a: ModelIdentity, b: ModelIdentity): IndependenceVerdict {
  const reasons: string[] = [];
  const caveats: string[] = [];
  if (a.canonicalId === b.canonicalId) {
    reasons.push(`both resolve to the same canonical model '${a.canonicalId}' (${a.provider}/${a.model} vs ${b.provider}/${b.model}; basis ${a.identityBasis}/${b.identityBasis})`);
  }
  const fa = familyOfName(a.model);
  const fb = familyOfName(b.model);
  if (reasons.length === 0) {
    if (a.identityBasis === "declared_only" && b.identityBasis === "declared_only") {
      caveats.push("identity_unproven: both models are declared_only; distinct names do not prove distinct models");
    } else if (a.identityBasis === "declared_only" || b.identityBasis === "declared_only") {
      caveats.push("identity_weak: one model identity is declared_only");
    }
    if (fa && fb && fa === fb) caveats.push(`same_family: both models belong to the '${fa}' family (different canonical ids)`);
    if (!fa || !fb) caveats.push("family_unknown: model family not in the family table for at least one model");
  }
  return { independent: reasons.length === 0, reasons, caveats };
}

/** Throws reviewer_not_independent when the pair is not independent. Returns caveats otherwise. */
export function assertIndependent(primary: ModelIdentity, reviewer: ModelIdentity): string[] {
  const v = checkIndependence(primary, reviewer);
  if (!v.independent) throw new FemidaError("reviewer_not_independent", `Reviewer is not independent from Primary: ${v.reasons.join("; ")}`, false);
  return v.caveats;
}
