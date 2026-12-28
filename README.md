# MetalliSense | IIT Madras–FedEx SMART Center Hackathon

## Round 2 submission

MetalliSense investigates a foundry HOLD, tests candidate causes against source records, and prepares a remediation package for human review. The review workflow leaves the live heat, charge and stock records untouched.

Run from the repository root with Node.js 22.12 or later:

    npm ci --prefix MetalliSense_Backend_Simple
    npm run --prefix MetalliSense_Backend_Simple verify:round2
    npm run --prefix MetalliSense_Backend_Simple verify:round2 -- --demo

[Design document](docs/MetalliSense-FedEx-Round-2-Design.pdf) · [Demo and API guide](docs/FEDEx-ROUND2.md) · [Usage declaration](docs/FEDEx-ROUND2-USAGE.md) · [Example packages](docs/round2-examples/)

### Round 2 evaluation evidence

| Criterion | Reproducible evidence |
| --- | --- |
| Detect and investigate | The verifier tests a healthy signal, a recorded HOLD, a rejected upload, an inventory shortage, and assessment failures. The reports include facts, hypothesis outcomes, and a timeline. |
| Diagnose beyond the initial alert | The [inventory example](docs/round2-examples/inventory-shortage.json) replays the ledger and identifies the movement that crossed the charge threshold. The [inspection example](docs/round2-examples/inspection-upload.json) compares upload and session records. |
| Recommend and validate | The [charge example](docs/round2-examples/charge-review.json) includes candidate results, impact, risks, independent validation, and rollback. |
| Stop at human approval | The verifier records a decision and compares the complete foundry snapshot before and after. It checks that stale or conflicting evidence blocks approval. |
| Review live | Run the charge demo or choose `--demo=schema` to trace a changed CSV contract and compare the rejected upload with an isolated replay. The demo uses synthetic records and a loopback assessment fixture. |

## Round 1 investigation

**IIT Madras–FedEx SMART Center Hackathon · Round 1**

MetalliSense turns a foundry **HOLD** into an evidence-backed diagnosis. The
investigator starts with an existing pre-melt gate result, explains which checks
blocked the heat, and returns confidence, evidence references, and a trace of its
reads. It leaves the heat and stock records untouched.

## Run the Round 1 demo

Use Node.js 22.12 or newer. Run these commands from the repository root:

```sh
npm ci --prefix MetalliSense_Backend_Simple
npm run --prefix MetalliSense_Backend_Simple verify:round1
```

The command runs the actual MetalliSense pre-melt routes with synthetic foundry
data and a local assessment fixture. It prints the investigation as JSON and
exits with an error if a check fails. After dependency installation, the demo
requires no credentials or external services.

## Follow one diagnosis

In the demo, heat **H-1053** is put on **HOLD**. The report distinguishes two
blockers and identifies the source of the predicted copper contribution.

| Evidence | Observation | What it establishes |
| --- | --- | --- |
| `E1` | The pre-melt gate recorded a HOLD. | The signal belongs to an actual gate decision in the demo run. |
| `E2` | Lot `PIG-1053` was quarantined. | The charge contained material ineligible for release. |
| `E3` | Predicted copper was **0.50%** against a **0.30%** grade limit. | The predicted charge chemistry exceeded the configured limit. |
| `E4` | The prediction attributes the copper contribution to `PIG-1053`. | The predicted breach can be traced to a specific input lot. |

The chemistry figures are predictions from synthetic charge records. A physical
heat requires independent measurement to confirm its composition.

## What the verifier checks

| Case | Expected result |
| --- | --- |
| Quarantined lot and predicted copper above limit | Confirm the incident and cite both blockers. |
| New heat with uninspected scrap | Identify the missing yard inspection from that heat's records. |
| Healthy heat | Classify a reported incident as a false alarm after a clean gate result. |
| Charge changed since the gate check | Report insufficient evidence for a current diagnosis. |
| Read-only investigation | Preserve the foundry store and exclude operator details from the dossier. |

## Investigation endpoint

After the normal gate check records a result, retrieve its diagnosis:

```http
GET /api/v2/premelt/heats/:heatId/investigation
```

The response includes `classification`, `severity`, `confidence`, `causes`,
`gaps`, `evidence`, and `trace`. Each cause cites the evidence IDs returned in
the same response. The endpoint uses bounded rules on recorded gate evidence
and makes zero external calls. Its scope is the pre-melt workflow.

[Read the investigator](MetalliSense_Backend_Simple/premeltGate/incidentInvestigation.js) ·
[Read the verifier](MetalliSense_Backend_Simple/verify-round1.js)

## Start MetalliSense

```sh
npm start --prefix MetalliSense_Backend_Simple
```

The backend defaults to port 3000. In a separate terminal:

```sh
npm ci --prefix MetalliSense_Frontend_R/MetalliSense_Frontend
npm run --prefix MetalliSense_Frontend_R/MetalliSense_Frontend dev
```

Open the URL Vite prints. To configure the other MetalliSense services, use the
example environment files in their component folders.
