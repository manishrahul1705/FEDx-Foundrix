# MetalliSense

Round 1 submission for the IIT Madras–FedEx SMART Center Hackathon.

MetalliSense investigates why a planned foundry heat was put on HOLD. It reads
the recorded pre-melt gate result and traces failed checks to lot release,
available stock, inspection, lab approval, or predicted chemistry. Each
diagnosis cites evidence and reports uncertainty when data is missing or stale.

## Reproduce the Round 1 demo

Use Node.js 22.12 or newer. From the repository root:

```sh
npm ci --prefix MetalliSense_Backend_Simple
npm run --prefix MetalliSense_Backend_Simple verify:round1
```

The verifier runs the existing MetalliSense routes with synthetic foundry
records and an isolated assessment fixture. It checks a live HOLD caused by a
quarantined lot and predicted excess copper, a different heat missing a yard
inspection, a healthy heat, and a prior result invalidated by a charge change.
It verifies that the investigation leaves the foundry store untouched.

## Investigate an existing heat

After the usual pre-melt gate check has produced a signal, read its diagnosis:

```http
GET /api/v2/premelt/heats/:heatId/investigation
```

The response includes classification, severity, confidence, evidence, and read
trace. Chemistry results are predictions and require independent measurement.
The investigator uses bounded rules and records its evidence reads. It makes
zero external calls during investigation.

## Start MetalliSense

```sh
npm start --prefix MetalliSense_Backend_Simple
```

The backend defaults to port 3000. In a separate terminal:

```sh
npm ci --prefix MetalliSense_Frontend_R/MetalliSense_Frontend
npm run --prefix MetalliSense_Frontend_R/MetalliSense_Frontend dev
```

Open the URL Vite prints. The existing product services can be configured using
their example environment files. The Round 1 verifier requires no credentials.
