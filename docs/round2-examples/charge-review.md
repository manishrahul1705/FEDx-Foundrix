# MetalliSense approval package d9b59c1b-08e9-4716-99bd-3aef10a64830

Heat **H-1053**, grade **SG-IRON**, target **1000 kg**.
Gate **G-H-1053-1** · **HOLD** · Review **APPROVED_FOR_REVIEW_RECORD**.
Package current: **yes**. Created 2026-12-28T14:15:24.854Z. Expires 2026-12-28T14:45:24.778Z.

## Outcome summary

- Cause (high confidence): The predicted concentration exceeded the recorded grade limit. The lot was ineligible for charging at the recorded gate check.
- Evidence: E1, E4, E5, E2
- Proposed next step: Draft passed the available local checks. Review the remaining validation before any operational decision.
- Validation: lot_status FAIL → PASS, residuals FAIL → PASS, spec_prediction WARN → PASS
- Still required: Independent risk assessment · Physical verification and reviewer confirmation of current lot availability
- Review: APPROVED_FOR_REVIEW_RECORD. Recorded gate: HOLD. Changes applied: no.

## Diagnosis and evidence

incident · high severity · high confidence

- Material release: The lot was ineligible for charging at the recorded gate check. (E1, E2)
- Chemistry prediction: The predicted concentration exceeded the recorded grade limit. (E1, E4, E5)
- E1 | premelt/heats/H-1053/gate/G-H-1053-1 | 2026-12-28T14:15:24.778Z | {"decision":"HOLD","stale":false,"validUntil":"2026-12-28T14:45:24.778Z"}
- E2 | premelt/heats/H-1053/gate/G-H-1053-1/checks/lot_status | 2026-12-28T14:15:24.778Z | {"kind":"lot_status","lotId":"PIG-1053","lotStatus":"QUARANTINED"}
- E3 | premelt/heats/H-1053/materials/ledger | 2026-12-28T14:15:24.833Z | {"kind":"material_ledger","lotId":"PIG-1053","exists":true,"availableKg":1500,"releaseStatus":"QUARANTINED"}
- E4 | premelt/heats/H-1053/gate/G-H-1053-1/checks/residuals | 2026-12-28T14:15:24.778Z | {"kind":"chemistry","actual":0.5,"limit":0.3,"element":"Cu","basis":"prediction"}
- E5 | premelt/heats/H-1053/gate/G-H-1053-1/prediction/sources/Cu | 2026-12-28T14:15:24.778Z | {"element":"Cu","contributors":\[{"lotId":"PIG-1053","sharePct":100}\]}
- Chemistry findings are predictions from charge inputs. Confirm measured composition independently.

## Recommendation and impact

Draft passed the available local checks. Review the remaining validation before any operational decision.
Candidates checked: 3. Stock reserved: no. Changes applied: no.

Draft source: same_grade_template H-1051
- ALY-0903: 0 kg → 11.8 kg
- ALY-0904: 0 kg → 7.8 kg
- PIG-0901: 0 kg → 392.2 kg
- PIG-1053: 1000 kg → 0 kg
- RET-1043: 0 kg → 490.2 kg
- SCR-0912: 0 kg → 98 kg

## Validation preview

Local result: LOCAL_CHECKS_PASSED. External risk: NOT_RUN. Physical validation: PENDING.
- charge_weight: PASS
- lot_status: PASS
- stock: PASS
- yard_inspection: PASS
- dri_quality: SKIP
- spec_prediction: PASS
- C: 3.3049% predicted, 3% to 4% (PASS)
- Si: 2.3889% predicted, 1.8% to 2.8% (PASS)
- Mn: 0.6984% predicted, 0.3% to 1% (PASS)
- P: 0.0346% predicted, 0.01% to 0.08% (PASS)
- S: 0.0132% predicted, 0.01% to 0.03% (PASS)
- residuals: PASS
- Cu: 0.0325% predicted, max 0.3% (PASS)
- Cr: 0.0248% predicted, max 0.08% (PASS)
- Ni: 0.0255% predicted, max 0.5% (PASS)
- Mo: 0.0054% predicted, max 0.1% (PASS)
- Sn: 0.0037% predicted, max 0.05% (PASS)

## Charge before and after

- charge_weight: PASS → PASS
- lot_status: FAIL → PASS
- stock: PASS → PASS
- yard_inspection: SKIP → PASS
- dri_quality: SKIP → SKIP
- spec_prediction: WARN → PASS
- C: 3.456% → 3.3049% predicted
- Si: 2.28% → 2.3889% predicted
- Mn: 0.6045% → 0.6984% predicted
- P: 0.035% → 0.0346% predicted
- S: 0.015% → 0.0132% predicted
- residuals: FAIL → PASS
- Cu: 0.5% → 0.0325% predicted
- Cr: 0.0194% → 0.0248% predicted
- Ni: 0.02% → 0.0255% predicted
- Mo: 0.005% → 0.0054% predicted
- Sn: 0.002% → 0.0037% predicted
- Independent risk assessment
- Physical verification and reviewer confirmation of current lot availability

## Remaining validation

- Compare the proposed lots, masses and local check results against the recorded HOLD.
- Confirm the lot identities, inspection and QA records, and current stock availability.
- Review the current grade limits and obtain an independent chemistry and risk assessment before any separately authorized plant workflow.

## Risks

- Predicted chemistry depends on lot inputs and recovery assumptions.
- Stock availability is a point-in-time check and does not reserve material.
- An external risk assessment and physical validation remain pending.

## Rollback

- Reject or return the package to discard the draft. The original charge and HOLD remain in place.
- If the source state changes, run a fresh gate check and regenerate the package.

## Human review

Execution permission: none. Reviewer identity: self-attested for the local demo.
- 2026-12-28T14:15:24.995Z | reviewer-1 | approve | reason recorded privately

## Hypotheses tested

- supported: The material ledger corroborates the recorded blocker. (E1, E2, E3)

## Timeline

- 2026-12-28T14:15:24.778Z | E1 | premelt/heats/H-1053/gate/G-H-1053-1
- 2026-12-28T14:15:24.778Z | E2 | premelt/heats/H-1053/gate/G-H-1053-1/checks/lot_status
- 2026-12-28T14:15:24.778Z | E4 | premelt/heats/H-1053/gate/G-H-1053-1/checks/residuals
- 2026-12-28T14:15:24.778Z | E5 | premelt/heats/H-1053/gate/G-H-1053-1/prediction/sources/Cu
- 2026-12-28T14:15:24.833Z | E3 | premelt/heats/H-1053/materials/ledger

## Trace and usage

- gate: ok (E1)
- materials/ledger: ok (E3)
- lot_status: ok (E2)
- residuals: ok (E4, E5)
- 2026-12-28T14:15:24.854Z | DIAGNOSIS_CAPTURED | G-H-1053-1
- 2026-12-28T14:15:24.854Z | DRAFT_VALIDATION | LOCAL_CHECKS_PASSED
- 2026-12-28T14:15:24.854Z | STOPPED_AT_REVIEW | PENDING_REVIEW
- 2026-12-28T14:15:24.995Z | HUMAN_DECISION_RECORDED | APPROVED_FOR_REVIEW_RECORD
External calls: 0. Model tokens: 0.
