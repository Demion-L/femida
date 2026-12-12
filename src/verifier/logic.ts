/**
 * Self-contained verifier logic for scenario `orders_cleanup_v1` (logic version orders_cleanup_v1/1).
 * Pure: no I/O, no network, no dynamic code. Shipped as a bundle (see bundle.ts); only imports ./lib and ./checks.
 */
import { buildCtx, mkObs } from "./checks/model.js";
import type { Ctx } from "./checks/model.js";
import { checkAggregates } from "./checks/aggregates.js";
import { checkDistinctSameIdPreserved, checkExactDuplicatesRemoved, checkNoUnexpectedChanges, checkUniquePreserved } from "./checks/preserved.js";
import { checkRejectedReported } from "./checks/rejected.js";
import type { ArtifactsByRole, CheckId, ObservationOut, VerifyRequestLike } from "./checks/types.js";

export const LOGIC_NAME = "femida-orders-cleanup-verifier";
export const LOGIC_VERSION = "orders_cleanup_v1/1";

const CHECKS: Array<[CheckId, (c: Ctx) => ObservationOut]> = [
  ["unique_preserved", checkUniquePreserved],
  ["exact_duplicates_removed", checkExactDuplicatesRemoved],
  ["distinct_same_id_preserved", checkDistinctSameIdPreserved],
  ["amounts_aggregates_correct", checkAggregates],
  ["rejected_rows_reported", checkRejectedReported],
  ["no_unexpected_changes", checkNoUnexpectedChanges],
];

/** Always returns exactly one observation per check id, in CHECK_IDS order. */
export function runChecks(request: VerifyRequestLike, artifactsByRole: ArtifactsByRole): ObservationOut[] {
  void request;
  let ctx: Ctx;
  try {
    ctx = buildCtx(artifactsByRole);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const empty = { art: artifactsByRole, hashes: { source: undefined, cleaned: undefined, aggregates: undefined, rejected: undefined } } as unknown as Ctx;
    return CHECKS.map(([id]) => mkObs(empty, id, "check_error", `Verifier failed while preparing data: ${msg}`, { error: msg }, []));
  }
  return CHECKS.map(([id, fn]) => {
    try {
      return fn(ctx);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return mkObs(ctx, id, "check_error", `Verifier fault in check: ${msg}`, { error: msg }, ["source", "cleaned", "aggregates", "rejected"]);
    }
  });
}
