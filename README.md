# FEDx Foundrix

Dispatch Trace investigates late shipment reports. It starts with one freshness
signal, reads the affected pipeline, and produces a diagnosis with a confidence
level and links to the underlying evidence. The investigation uses read-only
telemetry. The demo generates synthetic shipments locally.

## Run

Use Python 3.12 or later. From the repository root:

~~~powershell
python incident-intelligence/run.py
~~~

Open [the dashboard](http://127.0.0.1:8765). Wait about 10 seconds for the pipeline
to collect readings. Select a stream to investigate it.

| Stream | What to check |
| --- | --- |
| eu-dispatch | Compare the incident with the last successful run. The source dropped a field the unchanged transform still requires. |
| apac-dispatch | The shipment source returned HTTP 429 and the transform received no input. |
| express-dispatch | Late reporting is confirmed, but missing contract and deployment records leave the cause open. |

Open the evidence links in the diagnosis to see the records behind each claim.
For a contract mismatch, the investigator compares the source and transform
with the last successful run. If the records cannot isolate which side changed,
the diagnosis identifies the mismatch and leaves its trigger open. The dossier
and investigation trace can be downloaded as JSON or Markdown.

## Verify

From the repository root, run the Round 1 check:

~~~powershell
python incident-intelligence/tests/live_smoke.py --round1
~~~

It starts a fresh local pipeline, checks six live signals, and prints each
diagnosis with its confidence, evidence IDs, and any evidence gaps.

For the full regression and restart checks:

~~~powershell
cd incident-intelligence
python -m unittest discover -s tests -v
python tests/live_smoke.py
~~~

The test suite covers source and transform changes, conflicting changes, missing
evidence, and recovery after an upstream interruption. The live smoke test
exercises six scenarios and verifies that saved investigations survive a restart.
