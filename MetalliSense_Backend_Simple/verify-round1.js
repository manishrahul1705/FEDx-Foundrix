const assert = require('node:assert/strict');
const { once } = require('node:events');
const { createServer } = require('node:http');
const express = require('express');

async function listen(server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return `http://127.0.0.1:${server.address().port}`;
}

async function main() {
  // The demo hosts its own assessment dependency so the gate exercises its
  // normal network path without using a configured service or external data.
  const assessment = createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ before_correction: { risk: 0.1, risk_band_p10_p90: [0.08, 0.15], drivers: [] } }));
    });
  });
  let backend;
  try {
    process.env.AGENT_SERVICE_URL = await listen(assessment);
    const store = require('./premeltGate/store');
    const app = express();
    app.use(express.json());
    app.use('/api/v2/premelt', require('./premeltGate/routes').router);
    backend = createServer(app);
    const prefix = `${await listen(backend)}/api/v2/premelt/heats`;
    async function request(path, body) {
      const response = await fetch(prefix + path, body === undefined ? {} : {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      const payload = await response.json();
      assert.equal(response.status, 200, JSON.stringify(payload));
      return payload.data;
    }

    const held = '/H-1053';
    assert.equal((await request(`${held}/investigation`)).classification, 'insufficient_evidence');
    const gate = await request(`${held}/gate-check`, { by: 'round1-demo@example.invalid' });
    assert.equal(gate.decision, 'HOLD');
    const snapshot = JSON.stringify(store.snapshot());
    const report = await request(`${held}/investigation`);
    assert.equal(JSON.stringify(store.snapshot()), snapshot, 'Investigation changed the foundry state');
    assert.equal(report.classification, 'incident');
    assert.equal(report.signal.gateId, gate.gateId);
    const ids = new Set(report.evidence.map(item => item.id));
    assert(report.causes.every(cause => cause.evidenceIds.length && cause.evidenceIds.every(id => ids.has(id))));
    assert(report.evidence.some(({ data }) => data.lotStatus === 'QUARANTINED' && data.lotId === 'PIG-1053'));
    assert(report.evidence.some(({ data }) => data.element === 'Cu' && data.actual > data.limit));
    assert(report.evidence.some(({ data }) => data.contributors?.some(lot => lot.lotId === 'PIG-1053')));
    assert(!JSON.stringify(report).includes('round1-demo@example.invalid'));
    console.log(JSON.stringify(report, null, 2));

    const other = await request('', {
      grade: 'SG-IRON', targetKg: 1000, charge: [{ lotId: 'SCR-0913', kg: 1000 }],
    });
    await request(`/${other.heatId}/gate-check`, {});
    const otherReport = await request(`/${other.heatId}/investigation`);
    assert(otherReport.evidence.some(({ data }) => data.kind === 'inspection_missing'));
    const clean = await request('/H-1051/gate-check', {});
    assert.equal(clean.decision, 'GO');
    assert.equal((await request('/H-1051/investigation')).classification, 'false_alarm');

    const state = store.heats.get('H-1053');
    state.charge = [{ lotId: 'PIG-1053', kg: 999 }];
    const stale = await request(`${held}/investigation`);
    assert.equal(stale.classification, 'insufficient_evidence');
    assert.equal(stale.causes.length, 0);
    console.log('Verified recorded HOLD, unseen heat, healthy gate, stale evidence, redaction, and read-only investigation.');
  } finally {
    if (backend) backend.close();
    assessment.close();
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
