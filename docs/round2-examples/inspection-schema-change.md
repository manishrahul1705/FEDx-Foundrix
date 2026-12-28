# MetalliSense approval package b7dc47e4-95fe-49df-8d6a-994ad4d1258f

Heat **H-1055**, grade **SG-IRON**, target **300 kg**.
Gate **G-H-1055-1** · **HOLD** · Review **NEEDS_EVIDENCE**.
Package current: **yes**. Created 2026-12-28T14:08:34.418Z. Expires 2026-12-28T14:38:34.386Z.

## Diagnosis and evidence

incident · high severity · high confidence

- Material release: The lot was ineligible for charging at the recorded gate check. (E1, E2)
- Inspection data contract: The inspection export lacked the required lot_id column. The adapter rejected it and the gate had no accepted inspection. (E6, E5, E1, E4)
- Yard inspection: The gate found no handheld inspection for a required lot. (E1, E4)
- E1 | premelt/heats/H-1055/gate/G-H-1055-1 | 2026-12-28T14:08:34.386Z | {"decision":"HOLD","stale":false,"validUntil":"2026-12-28T14:38:34.386Z"}
- E2 | premelt/heats/H-1055/gate/G-H-1055-1/checks/lot_status | 2026-12-28T14:08:34.386Z | {"kind":"lot_status","lotId":"CIS-0921","lotStatus":"AWAITING_QA"}
- E3 | premelt/heats/H-1055/materials/ledger | 2026-12-28T14:08:34.418Z | {"kind":"material_ledger","lotId":"CIS-0921","exists":true,"availableKg":650,"releaseStatus":"AWAITING_QA"}
- E4 | premelt/heats/H-1055/gate/G-H-1055-1/checks/yard_inspection | 2026-12-28T14:08:34.386Z | {"kind":"inspection_missing","lotId":"CIS-0921"}
- E5 | premelt/heats/H-1055/gun/session-index | 2026-12-28T14:08:34.418Z | {"kind":"inspection_session_index","lotId":"CIS-0921","recordedByGate":0,"legacyTimestampUnknown":false}
- E6 | premelt/heats/H-1055/gun/import-audit | 2026-12-28T14:08:34.368Z | {"kind":"inspection_import_rejected","lotId":"CIS-0921","code":"SCHEMA_MISSING_LOT_ID","missingRequiredColumn":"lot_id"}

## Recommendation and impact

Resolve the missing evidence or failed assessment before proposing a charge revision.
Candidates checked: 0. Stock reserved: no. Changes applied: no.

**Yard data steward** (E6)
- Confirm the exporter mapping with the source owner and supply a staging export with the required lot_id column.
- Impact: Restores the evidence path for the affected inspection.
- Risk: A corrected file could still carry readings from the wrong lot or incomplete measurements.
- Validation: Confirm the lot identifier, required columns, and a single complete session in staging before requesting review.
- Rollback: Discard the staged export and keep the charge on HOLD.

## Inspection before and after

Before: FAIL (E6). After staged replay: PASS; screening RELEASED.
Live inspection and lot release remain unchanged.
- Verify the staged export against the source readings
- Have the yard data owner review the actual inspection and obtain a fresh gate result

## Remaining validation

- Resolve the evidence gaps with the source owner, obtain a new gate result, and regenerate the package.

## Risks

- Predicted chemistry depends on lot inputs and recovery assumptions.
- Stock availability is a point-in-time check and does not reserve material.
- An external risk assessment and physical validation remain pending.

## Rollback

- Reject or return the package to discard the draft. The original charge and HOLD remain in place.
- If the source state changes, run a fresh gate check and regenerate the package.

## Human review

Execution permission: none. Reviewer identity: self-attested for the local demo.

## Hypotheses tested

- supported: The material ledger corroborates the recorded blocker. (E1, E2, E3)
- ruled_out: An accepted inspection was already available to the gate. (E1, E4, E5)
- supported: An inspection upload was rejected before the gate check. (E6, E1, E4)

## Timeline

- 2026-12-28T14:08:34.368Z | E6 | premelt/heats/H-1055/gun/import-audit
- 2026-12-28T14:08:34.386Z | E1 | premelt/heats/H-1055/gate/G-H-1055-1
- 2026-12-28T14:08:34.386Z | E2 | premelt/heats/H-1055/gate/G-H-1055-1/checks/lot_status
- 2026-12-28T14:08:34.386Z | E4 | premelt/heats/H-1055/gate/G-H-1055-1/checks/yard_inspection
- 2026-12-28T14:08:34.418Z | E3 | premelt/heats/H-1055/materials/ledger
- 2026-12-28T14:08:34.418Z | E5 | premelt/heats/H-1055/gun/session-index

## Trace and usage

- gate: ok (E1)
- materials/ledger: ok (E3)
- lot_status: ok (E2)
- gun/session-index: ok (E5)
- gun/import-audit: ok (E6)
- yard_inspection: ok (E4)
- 2026-12-28T14:08:34.418Z | DIAGNOSIS_CAPTURED | G-H-1055-1
- 2026-12-28T14:08:34.418Z | DRAFT_VALIDATION | WITHHELD
- 2026-12-28T14:08:34.418Z | STOPPED_AT_REVIEW | NEEDS_EVIDENCE
External calls: 0. Model tokens: 0.
