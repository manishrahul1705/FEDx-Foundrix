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
| eu-dispatch | The source payload changed and the deployed transform still requires the old field. |
| apac-dispatch | The shipment source returned HTTP 429 and the transform received no input. |
| express-dispatch | Late reporting is confirmed, but missing contract and deployment records leave the cause open. |

Open the evidence links in the diagnosis to see the records behind each claim.
The investigation trace shows the reads in order. The dossier can be downloaded
as JSON or Markdown.

## Verify

~~~powershell
cd incident-intelligence
python -m unittest discover -s tests -v
python tests/live_smoke.py
~~~

The release passed 25 regression tests, six live scenarios, and desktop and
mobile browser checks in a fresh Windows environment.
