# MetalliSense for IIT Madras–FedEx SMART Center | Level 2

MetalliSense investigates a recorded Pre-Melt Gate signal from its running foundry data platform. It links the decision to typed stock, inspection, lab, and chemistry evidence, then evaluates a proposed charge in an isolated preview. The workflow stops with a human-readable approval package and a separate decision record.

## Demonstrate the workflow

Run these commands from the project root. Use `npm.cmd` if PowerShell blocks `npm`.

```text
npm --prefix MetalliSense_Backend_Simple ci
npm --prefix MetalliSense_Backend_Simple run verify:round1
npm --prefix MetalliSense_Backend_Simple run verify:round2
npm --prefix MetalliSense_Backend_Simple run verify:unseen
npm --prefix MetalliSense_Backend_Simple run verify:round2 -- --demo=schema
npm --prefix MetalliSense_Backend_Simple run verify:round2 -- --demo=inspection
npm --prefix MetalliSense_Backend_Simple run verify:round2 -- --demo
```

The demo starts the existing Express routes on loopback with the project's seeded stock and heats. A local fixture answers the normal gate's risk assessment request. Investigating a recorded gate and generating its package make zero external calls and use zero model tokens. The demo needs no provider keys and uses synthetic foundry records.

`verify:unseen` runs all eight independent scenarios through the local API and exits with a nonzero status if any fail. Approval reports start with a short outcome summary that links the leading causes to evidence and shows the validation result, remaining checks, and approval state.

[Runtime and usage declaration](FEDEx-ROUND2-USAGE.md) · [Exported example packages](round2-examples/)

1. **Detection.** Run the gate for `H-1053`. The gate records `HOLD`. The investigation identifies `PIG-1053` as quarantined and the sole copper contributor in the recorded prediction. The projected copper is 0.50% against a 0.30% limit.
2. **Recommendation.** Open the approval package. Show the proposed lot and weight changes, the validation checks and their numeric limits, and the outstanding external risk and physical validation.
3. **Human review.** Choose `approve`, `reject`, or `return`, then enter a reviewer name and reason. An empty decision leaves the package pending. Show that the heat remains `HOLD` and that the recorded decision reports zero applied changes.
4. **Failure cases.** Start `--demo=inspection` to see a rejected upload traced to the session index and a review that accepts return or rejection. Start `--demo=inventory` to reproduce a stock shortfall on a newly created lot and trace the exact ledger movement that crossed the required balance. The automated verifier also exercises contradictory source records, stale review rejection, and several assessment failures. It compares complete foundry snapshots before and after review.

The schema demo sends a simulated device export with a renamed `lot_id` column through the actual upload route. The investigation links the import rejection, missing accepted session and HOLD, and excludes the unrelated failed upload. The terminal then stages a synthetic export with the expected column and displays the schema check before and after. The preview stores only its result in the package. It leaves the inspection session, inventory, and HOLD untouched, and the package still needs evidence and a human decision.

For charge drafts the report compares the same local checks and predicted chemistry on the original and proposed charges. It lists the external assessment and physical validation that remain pending.

To regenerate the example packages, add `-- --export=/absolute/path` to the `verify:round2` command. It writes JSON and Markdown pairs for the charge, inspection upload, inspection schema change, stock shortage and assessment contract incidents after the acceptance checks pass.

The verifier also checks HTTP 429 recovery and new upstream check types. A 429 records a valid `Retry-After` when available and gives the service owner a recovery plan. The investigation sends no retry. An unknown check is cited by its ordinal in the failed-check list. If the gate provides a typed diagnostic such as `diagnostics: { kind: "schema_version", expected: 2, observed: 3 }`, the investigator can identify the mismatch without recognizing the check name. Sparse signals request the specific source record needed and withhold a draft.

## How it works

| Stage | Inputs and outputs |
|---|---|
| Observe | Reads the latest gate record, the heat's current fingerprint, and gate expiry. Classifies a current `HOLD` as an incident, `WARN` as a warning, and `GO` as a false alarm. Stale or missing results produce insufficient evidence. |
| Investigate | Uses the gate signal to select bounded source readers. It replays stock movements through the gate time, checks competing inspection hypotheses against the upload audit and session index at the time of the inspection read, inspects lab records, and distinguishes assessment transport and response-contract failures. Facts, hypothesis outcomes and timeline entries cite numbered evidence. Conflicting source records reduce confidence and block a charge draft. |
| Propose | Evaluates up to 12 same-material replacements and 12 same-grade charge templates against current stock and grade. It favors fewer changed lots, then less mass changed. Withheld drafts include follow-up actions tied to the observed failure, with impact, risk, validation and rollback. |
| Validate | Reuses local gate checks for charge weight, material release, stock, yard inspection, lab QA, grade ranges and residual chemistry. A draft with local failures or warnings is withheld. The normal gate's external assessment is outside the preview. |
| Review | Binds the package to the recorded gate, charge, relevant lot versions and stock, and rules. A changed or expired package cannot accept a decision. The review path writes only the separate approval record. The trace records how the investigation reached the approval gate and the decision entered there. |

## Approval package API

All paths below are relative to `/api/v2/premelt`. Use the existing backend's port or the development port configured for your run.

| Method and path | Output |
|---|---|
| `GET /heats/:heatId/investigation` | Classification, confidence, causes, evidence, gaps, trace, and usage. |
| `POST /heats/:heatId/remediation` | Create or retrieve the current package for the heat's recorded HOLD. |
| `GET /heats/:heatId/remediation/:packageId` | Current package, including proposed impact, risks, validation, rollback and review status. |
| `GET /heats/:heatId/remediation/:packageId/report` | Markdown report. Add `?format=json` for the complete machine-readable record. |
| `POST /heats/:heatId/remediation/:packageId/decision` | Record a human decision. Requires `action`, `reviewer` and `reason`. |
| `POST /heats/:heatId/remediation/:packageId/inspection-preview` | Stage corrected inspection CSV with `{ lotId, csv }` for the lot cited by a schema-drift package. Adds a before/after summary to that package. |

```json
{
  "action": "approve",
  "reviewer": "Demo Engineer",
  "reason": "Reviewed the evidence, draft, and required follow-up checks."
}
```

`APPROVED_FOR_REVIEW_RECORD` records acceptance of the proposal for review. Stock reservation and execution are disabled in this workflow. An unresolved package accepts a rejection or return for more evidence. A missing or stale gate returns HTTP `409` on package creation, and a stale package returns `409` on decision submission.

## Demo boundaries

Reviewer names are self-attested. The terminal demo uses a temporary reviewer credential. For a standalone deployment, set `PREMELT_REVIEW_TOKEN` and send it in an `Authorization: Bearer` header for decisions. Without a configured credential, the decision endpoint accepts local non-browser requests only. Exports show a package-scoped reviewer reference and whether a reason was recorded. Packages and their private reviewer fields are held in the backend process and cleared on restart or demo reset. Use the JSON report to retain shareable evidence and decisions. All chemistry figures shown here are predictions from synthetic lot data. Unrecognized check types produce an evidence gap. External evidence sources require a dedicated reader.
