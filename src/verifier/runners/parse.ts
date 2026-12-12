import { z } from "zod";
import { CHECK_IDS, FemidaError, ObservationSchema } from "../../contracts/index.js";
import type { Observation } from "../../contracts/index.js";

const OutSchema = z.object({ observations: z.array(ObservationSchema) });

/** Parses and validates logic output; requires exactly one observation per check id. */
export function parseObservations(stdout: string, where: string): Observation[] {
  let raw: unknown;
  try {
    raw = JSON.parse(stdout);
  } catch {
    throw new FemidaError("verifier_failed", `${where}: output is not valid JSON`);
  }
  const p = OutSchema.safeParse(raw);
  if (!p.success) throw new FemidaError("verifier_failed", `${where}: output failed validation: ${p.error.message.slice(0, 500)}`);
  const ids = p.data.observations.map((o) => o.check).sort().join(",");
  if (ids !== [...CHECK_IDS].sort().join(",")) throw new FemidaError("verifier_failed", `${where}: expected exactly one observation per check id, got ${ids}`);
  return p.data.observations;
}
