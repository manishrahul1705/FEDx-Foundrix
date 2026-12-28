# MetalliSense approval package c72eed4d-7f3f-4cfd-b4ab-2ebaa2480d05

Heat **H-1059**, grade **SG-IRON**, target **1020 kg**.
Gate **G-H-1059-1** · **HOLD** · Review **PENDING_REVIEW**.
Package current: **yes**. Created 2026-12-28T14:15:25.945Z. Expires 2026-12-28T14:45:25.913Z.

## Outcome summary

- Cause (high confidence): A ledger movement reduced previously sufficient stock below the charge requirement, and the reconstructed balance matches the gate. The requested mass exceeded the available stock.
- Evidence: E5, E4, E1, E2
- Proposed next step: Draft passed the available local checks. Review the remaining validation before any operational decision.
- Validation: stock FAIL → PASS
- Still required: Independent risk assessment · Physical verification and reviewer confirmation of current lot availability
- Review: PENDING_REVIEW. Recorded gate: HOLD. Changes applied: no.

## Diagnosis and evidence

incident · high severity · high confidence

- Stock movement: A ledger movement reduced previously sufficient stock below the charge requirement, and the reconstructed balance matches the gate. (E5, E4, E1, E2)
- Inventory: The requested mass exceeded the available stock. (E1, E2)
- E1 | premelt/heats/H-1059/gate/G-H-1059-1 | 2026-12-28T14:15:25.913Z | {"decision":"HOLD","stale":false,"validUntil":"2026-12-28T14:45:25.913Z"}
- E2 | premelt/heats/H-1059/gate/G-H-1059-1/checks/stock | 2026-12-28T14:15:25.913Z | {"kind":"stock_shortage","lotId":"PIG-0923","actual":360,"limit":400}
- E3 | premelt/heats/H-1059/materials/ledger | 2026-12-28T14:15:25.938Z | {"kind":"material_ledger","lotId":"PIG-0923","exists":true,"availableKg":360,"releaseStatus":"RELEASED"}
- E4 | premelt/heats/H-1059/materials/movement-replay | 2026-12-28T14:15:25.939Z | {"kind":"stock_movement_replay","lotId":"PIG-0923","entries":2,"balanceAtGateKg":360,"requiredKg":400}
- E5 | premelt/heats/H-1059/materials/movement | 2026-12-28T14:15:25.898Z | {"kind":"stock_threshold_crossing","lotId":"PIG-0923","movementId":"MV-02713","type":"ADJUST","beforeKg":500,"afterKg":360,"changeKg":-140,"requiredKg":400}

## Recommendation and impact

Draft passed the available local checks. Review the remaining validation before any operational decision.
Candidates checked: 5. Stock reserved: no. Changes applied: no.

Draft source: same_material_substitution
- PIG-0901: 0 kg → 400 kg
- PIG-0923: 400 kg → 0 kg

## Validation preview

Local result: LOCAL_CHECKS_PASSED. External risk: NOT_RUN. Physical validation: PENDING.
- charge_weight: PASS
- lot_status: PASS
- stock: PASS
- yard_inspection: PASS
- dri_quality: SKIP
- spec_prediction: PASS
- C: 3.305% predicted, 3% to 4% (PASS)
- Si: 2.3864% predicted, 1.8% to 2.8% (PASS)
- Mn: 0.7012% predicted, 0.3% to 1% (PASS)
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
- lot_status: PASS → PASS
- stock: FAIL → PASS
- yard_inspection: PASS → PASS
- dri_quality: SKIP → SKIP
- spec_prediction: PASS → PASS
- C: 3.305% → 3.305% predicted
- Si: 2.3864% → 2.3864% predicted
- Mn: 0.7012% → 0.7012% predicted
- P: 0.0346% → 0.0346% predicted
- S: 0.0132% → 0.0132% predicted
- residuals: PASS → PASS
- Cu: 0.0325% → 0.0325% predicted
- Cr: 0.0248% → 0.0248% predicted
- Ni: 0.0255% → 0.0255% predicted
- Mo: 0.0054% → 0.0054% predicted
- Sn: 0.0037% → 0.0037% predicted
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

## Hypotheses tested

- supported: The material ledger corroborates the recorded blocker. (E1, E2, E3)
- supported: A recorded movement reduced a previously adequate balance below the requested mass. (E5, E4, E1, E2)

## Timeline

- 2026-12-28T14:15:25.898Z | E5 | premelt/heats/H-1059/materials/movement
- 2026-12-28T14:15:25.913Z | E1 | premelt/heats/H-1059/gate/G-H-1059-1
- 2026-12-28T14:15:25.913Z | E2 | premelt/heats/H-1059/gate/G-H-1059-1/checks/stock
- 2026-12-28T14:15:25.938Z | E3 | premelt/heats/H-1059/materials/ledger
- 2026-12-28T14:15:25.939Z | E4 | premelt/heats/H-1059/materials/movement-replay

## Trace and usage

- gate: ok (E1)
- materials/ledger: ok (E3)
- materials/movement-replay: ok (E4)
- materials/movement: ok (E5)
- stock: ok (E2)
- 2026-12-28T14:15:25.945Z | DIAGNOSIS_CAPTURED | G-H-1059-1
- 2026-12-28T14:15:25.945Z | DRAFT_VALIDATION | LOCAL_CHECKS_PASSED
- 2026-12-28T14:15:25.945Z | STOPPED_AT_REVIEW | PENDING_REVIEW
External calls: 0. Model tokens: 0.
