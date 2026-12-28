# MetalliSense approval package 84b5ea19-4ada-452e-bb2b-86f6527e89df

Heat **H-1051**, grade **SG-IRON**, target **1020 kg**.
Gate **G-H-1051-6** · **HOLD** · Review **NEEDS_EVIDENCE**.
Package current: **yes**. Created 2026-12-28T14:08:35.137Z. Expires 2026-12-28T14:38:35.109Z.

## Diagnosis and evidence

incident · high severity · high confidence

- Assessment transport or contract: The assessment service replied with data outside the expected response contract. (E3, E1, E2)
- Service dependency: The configured risk assessment dependency did not return a usable result. (E1, E2)
- E1 | premelt/heats/H-1051/gate/G-H-1051-6 | 2026-12-28T14:08:35.109Z | {"decision":"HOLD","stale":false,"validUntil":"2026-12-28T14:38:35.109Z"}
- E2 | premelt/heats/H-1051/gate/G-H-1051-6/checks/ai_assessment | 2026-12-28T14:08:35.109Z | {"kind":"dependency_unavailable"}
- E3 | premelt/heats/H-1051/assessment/request-receipt | 2026-12-28T14:08:35.108Z | {"kind":"assessment_request_receipt","outcome":"RESPONSE_CONTRACT","httpStatus":200,"durationMs":3}
- Dependency availability explains the failed check. Its internal failure reason requires service telemetry.

## Recommendation and impact

Resolve the missing evidence or failed assessment before proposing a charge revision.
Candidates checked: 0. Stock reserved: no. Changes applied: no.

**Assessment service owner** (E3)
- Compare the deployed response schema against the consumer contract in staging.
- Impact: Restores the ability to obtain an assessment for the blocked workflow.
- Risk: An apparent recovery can hide repeated failures or invalid risk values.
- Validation: Replay a synthetic request in staging and confirm the expected schema, bounded risk values, and stable latency.
- Rollback: Discard the staged candidate and retain the current fail-safe HOLD.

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

- ruled_out: The assessment returned a valid risk result that reached the hold threshold. (E3, E1, E2)

## Timeline

- 2026-12-28T14:08:35.108Z | E3 | premelt/heats/H-1051/assessment/request-receipt
- 2026-12-28T14:08:35.109Z | E1 | premelt/heats/H-1051/gate/G-H-1051-6
- 2026-12-28T14:08:35.109Z | E2 | premelt/heats/H-1051/gate/G-H-1051-6/checks/ai_assessment

## Trace and usage

- gate: ok (E1)
- assessment/request-receipt: ok (E3)
- ai_assessment: ok (E2)
- 2026-12-28T14:08:35.137Z | DIAGNOSIS_CAPTURED | G-H-1051-6
- 2026-12-28T14:08:35.137Z | DRAFT_VALIDATION | WITHHELD
- 2026-12-28T14:08:35.137Z | STOPPED_AT_REVIEW | NEEDS_EVIDENCE
External calls: 0. Model tokens: 0.
