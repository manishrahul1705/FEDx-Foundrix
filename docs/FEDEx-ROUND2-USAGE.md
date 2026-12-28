# MetalliSense Round 2 usage declaration

| Scope | Implementation and usage |
|---|---|
| Investigate, diagnose, and prepare the package | Deterministic Node.js workflow. Tested on Node.js 24.13.1. No model, prompt, or stochastic seed applies. Zero model tokens and zero external calls. `diagnosis.usage.evidenceReads` counts trace read steps, and `usage.candidatePreviews` counts local draft evaluations. |
| Synthetic gate signal in the live demo | One loopback HTTP call per gate assessment with a nonempty prediction. The verifier's synthetic service returns a fixed `0.10` risk with a `0.08–0.15` band or fixture failures. Zero model tokens and zero external services. |
| Existing risk assessment integration | The normal gate can use the project Agent's `/premelt/assess` via `AGENT_SERVICE_URL`. The exported examples use the fixture. Approval generation does not invoke the assessment integration. |
| Reproducibility | Scenario records are seeded by the existing Pre-Melt Gate store, including the deterministic handheld simulator fixture. The active grade limits and gate rules come from `premeltGate/config.js` and the grade store. Reports include timestamps and package IDs assigned at runtime. |
| Dependencies and attribution | Express (MIT), Axios (MIT), csv-parse (MIT), Node-OPCUA (MIT). Exact dependency versions and dependency licence metadata are recorded in the backend lockfile. The implementation extends the existing MetalliSense-Gnani codebase. |

The judged incident workflow is distinct from Kural's voice assistant. Voice recognition, speech synthesis and explanation providers are outside the Round 2 demo and its usage totals. The sample packages contain synthetic heat and lot data. Exports omit reviewer names, free-text reasons, raw request and response bodies, and rejected upload contents.

The pre-existing foundry application supplies the simulated data platform and checks. The FedEx submission covers the incident investigation, remediation preview, approval workflow, and their verifier and examples.
