import { FemidaError, PackageInputSchema, type PackageInput } from "../contracts/index.js";

export interface PackageProblem { path: string; message: string }

export class PackageInvalidError extends FemidaError {
  constructor(public problems: PackageProblem[]) {
    super("package_invalid", `package invalid: ${problems.map((p) => `${p.path || "(root)"}: ${p.message}`).join("; ")}`, false);
  }
}

function dupes<T>(items: T[], idOf: (t: T) => string, base: string, label: string, out: PackageProblem[]): void {
  const seen = new Map<string, number>();
  items.forEach((it, i) => {
    const id = idOf(it);
    if (id.toLowerCase().startsWith("obs:")) out.push({ path: `${base}[${i}].id`, message: `${label} id "${id}" uses the reserved "obs:" prefix (verifier observations only)` });
    const first = seen.get(id);
    if (first !== undefined) out.push({ path: `${base}[${i}].id`, message: `duplicate ${label} id "${id}" (first at index ${first})` });
    else seen.set(id, i);
  });
}

/** Structural (zod) + referential validation. Throws PackageInvalidError (FemidaError package_invalid). */
export function validatePackage(input: unknown, packageExists: (id: string) => boolean): PackageInput {
  const parsed = PackageInputSchema.safeParse(input);
  if (!parsed.success) {
    throw new PackageInvalidError(parsed.error.issues.map((i) => ({ path: i.path.map(String).join("."), message: i.message })));
  }
  const p = parsed.data;
  const problems: PackageProblem[] = [];

  dupes(p.criteria, (c) => c.id, "criteria", "criterion", problems);
  dupes(p.artifacts, (a) => a.id, "artifacts", "artifact", problems);
  dupes(p.claims, (c) => c.id, "claims", "claim", problems);
  dupes(p.evidence, (e) => e.id, "evidence", "evidence", problems);

  const artifacts = new Map(p.artifacts.map((a) => [a.id, a]));
  const evidenceIds = new Set(p.evidence.map((e) => e.id));

  p.criteria.forEach((c, i) => {
    const seen = new Set<string>();
    (c.linkedChecks ?? []).forEach((chk, j) => {
      if (seen.has(chk)) problems.push({ path: `criteria[${i}].linkedChecks[${j}]`, message: `duplicate linked check "${chk}"` });
      seen.add(chk);
    });
  });
  p.claims.forEach((c, i) => c.evidenceRefs.forEach((r, j) => {
    if (!evidenceIds.has(r)) problems.push({ path: `claims[${i}].evidenceRefs[${j}]`, message: `evidence "${r}" does not exist` });
  }));
  p.evidence.forEach((e, i) => {
    if (e.artifactId !== undefined && !artifacts.has(e.artifactId)) {
      problems.push({ path: `evidence[${i}].artifactId`, message: `artifact "${e.artifactId}" does not exist` });
    }
  });

  const v = p.verification;
  if (v) {
    const expect = (key: string, id: string | undefined, role: string): void => {
      if (id === undefined) return;
      const a = artifacts.get(id);
      if (!a) problems.push({ path: `verification.${key}`, message: `artifact "${id}" does not exist` });
      else if (a.role !== role) problems.push({ path: `verification.${key}`, message: `artifact "${id}" has role "${a.role}", expected "${role}"` });
    };
    expect("sourceArtifactId", v.sourceArtifactId, "source_data");
    expect("cleanedArtifactId", v.cleanedArtifactId, "cleaned_result");
    expect("aggregatesArtifactId", v.aggregatesArtifactId, "aggregates");
    expect("rejectedArtifactId", v.rejectedArtifactId, "rejected_report");
  }
  if (p.previousPackageId !== undefined && !packageExists(p.previousPackageId)) {
    problems.push({ path: "previousPackageId", message: `package "${p.previousPackageId}" does not exist` });
  }
  if (problems.length) throw new PackageInvalidError(problems);
  return p;
}
