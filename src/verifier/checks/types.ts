export type CheckId =
  | "unique_preserved" | "exact_duplicates_removed" | "distinct_same_id_preserved"
  | "amounts_aggregates_correct" | "rejected_rows_reported" | "no_unexpected_changes";
export type Status = "confirmed_ok" | "defect_found" | "insufficient_data" | "check_error";

export interface ArtifactInput { id: string; name?: string; format: string; content: string }
export interface VerifyRequestLike {
  scenario: string;
  sourceArtifactId: string;
  cleanedArtifactId: string;
  aggregatesArtifactId?: string | undefined;
  rejectedArtifactId?: string | undefined;
}
export interface ArtifactsByRole {
  source?: ArtifactInput | undefined;
  cleaned?: ArtifactInput | undefined;
  aggregates?: ArtifactInput | undefined;
  rejected?: ArtifactInput | undefined;
}
export interface ObservationOut {
  id: string;
  check: CheckId;
  status: Status;
  rationale: string;
  details: Record<string, unknown>;
  inputs: Array<{ artifactId: string; sha256: string }>;
  provenance: { claimed: "femida_verifier"; established: "femida_verifier" };
}
