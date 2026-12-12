import type { ArtifactsByRole, VerifyRequestLike } from "../checks/types.js";
import type { LogicBundle } from "../bundle.js";
import type { Observation } from "../../contracts/index.js";

export interface RunnerInput {
  request: VerifyRequestLike;
  artifacts: ArtifactsByRole;
}
export interface RunnerOutput {
  observations: Observation[];
  conditions: Record<string, unknown>;
  cleanup?: { attempted: boolean; succeeded: boolean; detail: string };
}
export interface Runner {
  readonly kind: "local" | "sandcovery";
  run(bundle: LogicBundle, input: RunnerInput): Promise<RunnerOutput>;
}
