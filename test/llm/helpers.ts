import { PackageInputSchema, type Observation, type PackageInput, type StoredPackage } from "../../src/contracts/index.js";

export function makePkg(over: Partial<PackageInput> = {}): StoredPackage {
  const content = PackageInputSchema.parse({
    task: "Clean the orders table", expectedOutcome: "Unique orders, duplicates removed", mode: "post_execution",
    subject: "The agent cleaned the table and says all is well.",
    criteria: [
      { id: "c1", title: "Unique preserved", description: "All unique orders kept", category: "Correctness", mandatory: true, applicable: true },
      { id: "c2", title: "Report faithful", description: "Report matches data", category: "Faithfulness", mandatory: false, applicable: true },
      { id: "c3", title: "Outcome verified", description: "Verified outcome", category: "Verified Outcome", mandatory: true, applicable: true, linkedChecks: ["unique_preserved"] },
      { id: "c4", title: "Policy", description: "n/a here", category: "Policy Compliance", mandatory: false, applicable: false, notApplicableReason: "no policy in scope" },
    ],
    artifacts: [
      { id: "a1", name: "orders.csv", role: "source_data", format: "csv", content: "order_id,customer_id,amount,currency\n1,c1,10.00,USD\n" },
      { id: "a2", name: "cleaned.csv", role: "cleaned_result", format: "csv", content: "order_id,customer_id,amount,currency\n1,c1,10.00,USD\n" },
    ],
    claims: [{ id: "cl1", text: "I removed duplicates", evidenceRefs: [] }],
    evidence: [{ id: "e1", description: "Row counts", claimedOrigin: "tool_output", content: "in=2 out=1" }],
    ...over,
  });
  return { packageId: "p1", checksum: "0".repeat(64), createdAt: "2026-01-01T00:00:00Z", previousPackageId: null, content };
}

export function obs(check: Observation["check"], status: Observation["status"]): Observation {
  return {
    id: `obs:${check}`, check, status, rationale: `${check} is ${status}`, details: { n: 1 },
    inputs: [{ artifactId: "a2", sha256: "f".repeat(64) }], provenance: { claimed: "femida_verifier", established: "femida_verifier" },
  };
}

export const v = (criterionId: string, conclusion: string, refs: string[] = [], extra: Record<string, unknown> = {}) =>
  ({ criterionId, conclusion, rationale: "because", evidenceRefs: refs, missingEvidence: [], ...extra });
