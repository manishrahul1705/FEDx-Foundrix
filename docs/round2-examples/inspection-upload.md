# MetalliSense approval package d2c4d72c-97b8-4b20-bea6-5f3ddb06a342

Heat **H-1054**, grade **SG-IRON**, target **1000 kg**.
Gate **G-H-1054-1** · **HOLD** · Review **RETURNED**.
Package current: **yes**. Created 2026-12-28T14:08:34.212Z. Expires 2026-12-28T14:38:34.176Z.

## Diagnosis and evidence

incident · high severity · high confidence

- Material release: The lot was ineligible for charging at the recorded gate check. (E1, E2)
- Inspection ingestion: The upload was rejected and the session index had no accepted inspection at the time of the HOLD. (E6, E5, E1, E4)
- Yard inspection: The gate found no handheld inspection for a required lot. (E1, E4)
- Chemistry prediction: The predicted concentration exceeded the recorded grade limit. (E1, E7, E8)
- E1 | premelt/heats/H-1054/gate/G-H-1054-1 | 2026-12-28T14:08:34.176Z | {"decision":"HOLD","stale":false,"validUntil":"2026-12-28T14:38:34.176Z"}
- E2 | premelt/heats/H-1054/gate/G-H-1054-1/checks/lot_status | 2026-12-28T14:08:34.176Z | {"kind":"lot_status","lotId":"SCR-0913","lotStatus":"AWAITING_QA"}
- E3 | premelt/heats/H-1054/materials/ledger | 2026-12-28T14:08:34.211Z | {"kind":"material_ledger","lotId":"SCR-0913","exists":true,"availableKg":8000,"releaseStatus":"AWAITING_QA"}
- E4 | premelt/heats/H-1054/gate/G-H-1054-1/checks/yard_inspection | 2026-12-28T14:08:34.176Z | {"kind":"inspection_missing","lotId":"SCR-0913"}
- E5 | premelt/heats/H-1054/gun/session-index | 2026-12-28T14:08:34.211Z | {"kind":"inspection_session_index","lotId":"SCR-0913","recordedByGate":0,"legacyTimestampUnknown":false}
- E6 | premelt/heats/H-1054/gun/import-audit | 2026-12-28T14:08:34.161Z | {"kind":"inspection_import_rejected","lotId":"SCR-0913","code":"MALFORMED_CSV"}
- E7 | premelt/heats/H-1054/gate/G-H-1054-1/checks/residuals | 2026-12-28T14:08:34.176Z | {"kind":"chemistry","actual":0.097,"limit":0.08,"element":"Cr","basis":"prediction"}
- E8 | premelt/heats/H-1054/gate/G-H-1054-1/prediction/sources/Cr | 2026-12-28T14:08:34.176Z | {"element":"Cr","contributors":\[{"lotId":"SCR-0913","sharePct":100}\]}
- Chemistry findings are predictions from charge inputs. Confirm measured composition independently.

## Recommendation and impact

Resolve the missing evidence or failed assessment before proposing a charge revision.
Candidates checked: 0. Stock reserved: no. Changes applied: no.

**Yard data steward** (E6)
- Obtain a corrected device export and validate its CSV structure in staging.
- Impact: Restores the evidence path for the affected inspection.
- Risk: A corrected file could still carry readings from the wrong lot or incomplete measurements.
- Validation: Confirm the lot identifier, required columns, and a single complete session in staging before requesting review.
- Rollback: Discard the staged export and keep the charge on HOLD.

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
- 2026-12-28T14:08:34.226Z | reviewer-1 | return | reason recorded privately

## Hypotheses tested

- supported: The material ledger corroborates the recorded blocker. (E1, E2, E3)
- ruled_out: An accepted inspection was already available to the gate. (E1, E4, E5)
- supported: An inspection upload was rejected before the gate check. (E6, E1, E4)

## Timeline

- 2026-12-28T14:08:34.161Z | E6 | premelt/heats/H-1054/gun/import-audit
- 2026-12-28T14:08:34.176Z | E1 | premelt/heats/H-1054/gate/G-H-1054-1
- 2026-12-28T14:08:34.176Z | E2 | premelt/heats/H-1054/gate/G-H-1054-1/checks/lot_status
- 2026-12-28T14:08:34.176Z | E4 | premelt/heats/H-1054/gate/G-H-1054-1/checks/yard_inspection
- 2026-12-28T14:08:34.176Z | E7 | premelt/heats/H-1054/gate/G-H-1054-1/checks/residuals
- 2026-12-28T14:08:34.176Z | E8 | premelt/heats/H-1054/gate/G-H-1054-1/prediction/sources/Cr
- 2026-12-28T14:08:34.211Z | E3 | premelt/heats/H-1054/materials/ledger
- 2026-12-28T14:08:34.211Z | E5 | premelt/heats/H-1054/gun/session-index

## Trace and usage

- gate: ok (E1)
- materials/ledger: ok (E3)
- lot_status: ok (E2)
- gun/session-index: ok (E5)
- gun/import-audit: ok (E6)
- yard_inspection: ok (E4)
- residuals: ok (E7, E8)
- 2026-12-28T14:08:34.212Z | DIAGNOSIS_CAPTURED | G-H-1054-1
- 2026-12-28T14:08:34.212Z | DRAFT_VALIDATION | WITHHELD
- 2026-12-28T14:08:34.212Z | STOPPED_AT_REVIEW | NEEDS_EVIDENCE
- 2026-12-28T14:08:34.226Z | HUMAN_DECISION_RECORDED | RETURNED
External calls: 0. Model tokens: 0.
