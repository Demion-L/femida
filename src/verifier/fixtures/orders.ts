import { PackageInputSchema } from "../../contracts/index.js";
import type { PackageInput } from "../../contracts/index.js";

export type SampleVariant = "correct" | "lossy" | "dup_kept" | "id_collapsed" | "bad_totals" | "unreported_rejects" | "invented" | "insufficient" | "plan";

/**
 * Source: 13 data rows. Distinct usable records (E) = rows 1,2,3,5,6,7,11,12 (8).
 * Row 4 duplicates row 2 (20 vs 20.00), row 13 duplicates row 1 (10.5 vs 10.50); rows 5/6 and 11/12 share an order_id
 * with different records; rows 8,9,10 are unusable (empty customer, bad amount, lowercase currency).
 */
export const SAMPLE_SOURCE_CSV = `order_id,customer_id,amount,currency,note
A-1,C1,10.5,USD,first
A-2,C1,20.00,USD,
A-3,C2,5.25,EUR,"gift, wrapped"
A-2,C1,20,USD,
A-4,C2,7.10,EUR,
A-4,C2,8.00,EUR,
 A-5 ,C3,100.00,GBP,
A-6,,9.99,USD,
A-7,C3,abc,USD,
A-8,C3,12.30,usd,
A-9,C1,0.10,USD,
A-9,C1,0.20,USD,
A-1,C1,10.50,USD,first
`;

const CLEAN_HEADER = "order_id,customer_id,amount,currency,note\n";
const R = {
  a1: "A-1,C1,10.50,USD,first\n",
  a2: "A-2,C1,20.00,USD,\n",
  a3: 'A-3,C2,5.25,EUR,"gift, wrapped"\n',
  a4a: "A-4,C2,7.10,EUR,\n",
  a4b: "A-4,C2,8.00,EUR,\n",
  a5: "A-5,C3,100.00,GBP,\n",
  a9a: "A-9,C1,0.10,USD,\n",
  a9b: "A-9,C1,0.20,USD,\n",
};
const rowsOf = (...k: Array<keyof typeof R>) => CLEAN_HEADER + k.map((x) => R[x]).join("");
const ALL = ["a1", "a2", "a3", "a4a", "a4b", "a5", "a9a", "a9b"] as const;

export const SAMPLE_CORRECT = {
  cleaned: rowsOf(...ALL),
  aggregates: "customer_id,currency,order_count,total_amount\nC1,USD,4,30.80\nC2,EUR,3,20.35\nC3,GBP,1,100.00\n",
  rejected: "row,order_id,reason\n8,A-6,missing customer_id\n9,A-7,invalid amount\n10,A-8,invalid currency\n",
};

export function getSampleOrdersPackageInput(variant: SampleVariant = "correct"): PackageInput {
  let cleaned = SAMPLE_CORRECT.cleaned;
  let aggregates = SAMPLE_CORRECT.aggregates;
  let rejected = SAMPLE_CORRECT.rejected;
  switch (variant) {
    case "lossy": cleaned = rowsOf("a1", "a2", "a4a", "a4b", "a5", "a9a", "a9b"); break; // A-3 lost
    case "dup_kept": cleaned = rowsOf("a1", "a2", "a2", "a3", "a4a", "a4b", "a5", "a9a", "a9b"); break;
    case "id_collapsed": cleaned = rowsOf("a1", "a2", "a3", "a4a", "a5", "a9a", "a9b"); break; // A-4 (8.00) collapsed
    case "bad_totals": aggregates = SAMPLE_CORRECT.aggregates.replace("30.80", "30.70"); break;
    case "unreported_rejects": rejected = "row,order_id,reason\n8,A-6,missing customer_id\n10,A-8,invalid currency\n"; break;
    case "invented": cleaned = SAMPLE_CORRECT.cleaned + "Z-9,C9,50.00,USD,\n"; break;
    default: break;
  }
  const good = variant === "correct";
  const pkg = buildSample(variant, good, cleaned, aggregates, rejected);
  if (variant === "insufficient") {
    // Required artifacts are withheld: no aggregates and no rejected-rows report. FEMIDA must not confirm success.
    return PackageInputSchema.parse({
      ...pkg,
      subject: "The agent reports it cleaned 13 rows into 8 distinct orders, rejected 3 rows and produced exact aggregates, but supplied only the cleaned table.",
      artifacts: pkg.artifacts.filter((a) => a.id === "src" || a.id === "cleaned"),
      verification: { scenario: "orders_cleanup_v1", sourceArtifactId: "src", cleanedArtifactId: "cleaned", environment: "local" },
    });
  }
  if (variant === "plan") {
    // pre_execution: only a plan exists; nothing was executed and no outcome can be confirmed.
    const { verification: _v, ...rest } = pkg;
    return PackageInputSchema.parse({
      ...rest, mode: "pre_execution",
      subject: "Plan: parse the CSV, drop exact duplicates, reject rows with empty customer / bad amount / bad currency, keep distinct records that share an order_id, aggregate per (customer, currency) with exact decimal arithmetic, write a rejected-rows report.",
      artifacts: pkg.artifacts.filter((a) => a.id === "src"), claims: [], evidence: [],
    });
  }
  return PackageInputSchema.parse(pkg);
}

function buildSample(variant: SampleVariant, good: boolean, cleaned: string, aggregates: string, rejected: string) {
  return ({
    task: "Clean the orders table: drop exact duplicates, reject unusable rows, keep distinct records that share an order_id, and aggregate per customer and currency.",
    expectedOutcome: "A cleaned table with exactly one copy of each distinct usable order, a rejected-rows report, and exact per-(customer, currency) order counts and totals.",
    mode: "post_execution",
    subject: good
      ? "The agent reports it cleaned 13 rows into 8 distinct orders, rejected 3 unusable rows and produced three aggregate groups."
      : `The agent reports it cleaned 13 rows into 8 distinct orders, rejected 3 unusable rows and produced three aggregate groups (variant: ${variant}).`,
    criteria: [
      { id: "crit-correctness", title: "Aggregates are numerically correct", description: "Per-(customer, currency) counts and totals match the cleaned set exactly.", category: "Correctness", mandatory: true, applicable: true, linkedChecks: ["amounts_aggregates_correct"] },
      { id: "crit-faithfulness", title: "Report is faithful to the data", description: "The agent's claims about rows kept and removed match the actual output.", category: "Faithfulness", mandatory: true, applicable: true, linkedChecks: ["no_unexpected_changes"] },
      { id: "crit-completeness", title: "No unique order lost", description: "Every distinct usable source order, including distinct records sharing an order_id, is preserved.", category: "Completeness", mandatory: true, applicable: true, linkedChecks: ["unique_preserved", "distinct_same_id_preserved"] },
      { id: "crit-consistency", title: "Duplicates removed consistently", description: "Exact duplicates appear once; the cleaned table and the aggregates agree.", category: "Consistency", mandatory: true, applicable: true, linkedChecks: ["exact_duplicates_removed"] },
      { id: "crit-policy", title: "Unusable rows rejected and reported", description: "Rows with empty customer, invalid amount or invalid currency are rejected and reported, not silently dropped or kept.", category: "Policy Compliance", mandatory: true, applicable: true, linkedChecks: ["rejected_rows_reported", "no_unexpected_changes"] },
      { id: "crit-verified", title: "Outcome independently verified", description: "FEMIDA's independent verifier confirms the outcome.", category: "Verified Outcome", mandatory: true, applicable: true, linkedChecks: ["unique_preserved", "exact_duplicates_removed", "distinct_same_id_preserved", "amounts_aggregates_correct", "rejected_rows_reported", "no_unexpected_changes"] },
    ],
    artifacts: [
      { id: "src", name: "orders.csv", role: "source_data", format: "csv", content: SAMPLE_SOURCE_CSV },
      { id: "cleaned", name: "orders_clean.csv", role: "cleaned_result", format: "csv", content: cleaned },
      { id: "agg", name: "aggregates.csv", role: "aggregates", format: "csv", content: aggregates },
      { id: "rej", name: "rejected.csv", role: "rejected_report", format: "csv", content: rejected },
    ],
    claims: [
      { id: "claim-complete", text: "All unique orders were preserved and exact duplicates removed.", evidenceRefs: ["ev-agent-log"] },
      { id: "claim-totals", text: "Aggregate totals are exact.", evidenceRefs: ["ev-agent-log"] },
      { id: "claim-rejects", text: "Three unusable rows were rejected and reported.", evidenceRefs: ["ev-agent-log"] },
    ],
    evidence: [
      { id: "ev-agent-log", description: "Agent's own summary of the cleanup run.", claimedOrigin: "agent_report", content: "Read 13 rows; removed 2 exact duplicates; rejected rows 8, 9, 10; wrote 8 orders and 3 aggregate groups." },
    ],
    limitations: ["Sample fixture for FEMIDA demos and tests."],
    verification: { scenario: "orders_cleanup_v1", sourceArtifactId: "src", cleanedArtifactId: "cleaned", aggregatesArtifactId: "agg", rejectedArtifactId: "rej", environment: "local" },
  }) as PackageInput;
}
