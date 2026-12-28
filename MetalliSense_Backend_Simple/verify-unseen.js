const { once } = require('node:events');
const { createServer } = require('node:http');
const { randomUUID } = require('node:crypto');
const assert = require('node:assert/strict');
const express = require('express');

const healthyRisk = { risk: 0.1, risk_band_p10_p90: [0.08, 0.15], drivers: [] };

async function listen(server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return `http://127.0.0.1:${server.address().port}`;
}

async function main() {
  let behavior = 'healthy';
  const assessor = createServer((req, res) => {
    const status = behavior === 'rate_limit' ? 429 : 200;
    res.writeHead(status, { 'Content-Type': 'application/json', ...(status === 429 && { 'Retry-After': '60' }) });
    const profile = behavior === 'null_driver' ? { ...healthyRisk, drivers: [null] }
      : behavior === 'reversed_band' ? { ...healthyRisk, risk_band_p10_p90: [0.9, 0.05] } : healthyRisk;
    res.end(JSON.stringify(status === 429 ? { message: 'synthetic service quota response' } : { before_correction: profile }));
  });
  let server;
  const results = [];
  try {
    process.env.AGENT_SERVICE_URL = await listen(assessor);
    process.env.PREMELT_REVIEW_TOKEN = randomUUID();
    const store = require('./premeltGate/store');
    const app = express();
    app.use(express.json());
    app.use('/api/v2/premelt', require('./premeltGate/routes').router);
    server = createServer(app);
    const base = `${await listen(server)}/api/v2/premelt`;
    async function api(path, body, method) {
      const result = await fetch(base + path, { method: method || (body === undefined ? 'GET' : 'POST'),
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.PREMELT_REVIEW_TOKEN}` },
        body: body === undefined ? undefined : JSON.stringify(body) });
      const payload = await result.json();
      return { status: result.status, data: payload.data, message: payload.message };
    }
    async function ok(path, body, method) {
      const result = await api(path, body, method);
      assert.equal(result.status, 200, `${path} ${result.message}`);
      return result.data;
    }
    async function check(name, fn) {
      try {
        await ok('/demo/reset', {});
        behavior = 'healthy';
        results.push({ name, ...await fn() });
      } catch (error) {
        results.push({ name, result: 'CHECK_ERROR', message: error.message });
      }
    }
    async function newHeat(charge, targetKg = 1000) {
      const h = await ok('/heats', { grade: 'SG-IRON', targetKg, charge });
      return `/heats/${h.heatId}`;
    }
    async function cleanHeat() {
      const template = await ok('/heats/H-1051');
      return newHeat(template.charge, template.targetKg);
    }
    async function dossier(path) {
      const gate = await ok(`${path}/gate-check`, {});
      assert.equal(gate.decision, 'HOLD');
      const state = JSON.stringify(store.snapshot());
      const pack = await ok(`${path}/remediation`, {});
      assert.equal(JSON.stringify(store.snapshot()), state);
      assert(pack.diagnosis.causes.every(item => item.evidenceIds.every(id => pack.diagnosis.evidence.some(source => source.id === id))));
      return pack;
    }
    const approve = { action: 'approve', reviewer: 'Synthetic reviewer', reason: 'Independent coverage audit.' };
    await check('New lot received below demand, with no later decrease', async () => {
      const lot = await ok('/lots', { materialType: 'PIG_IRON', receivedKg: 170, declared: { C: 4.1, Si: 1.1, Mn: 0.55 } });
      const path = await newHeat([{ lotId: lot.lotId, kg: 200 }], 200);
      const pack = await dossier(path);
      assert(pack.diagnosis.evidence.some(item => item.data.kind === 'stock_shortage' && item.data.actual === 170 && item.data.limit === 200));
      assert(!pack.diagnosis.evidence.some(item => item.data.kind === 'stock_threshold_crossing'));
      assert(pack.diagnosis.hypotheses.some(item => item.result === 'ruled_out' && item.statement.startsWith('A recorded movement')));
      return { result: 'PASS', detail: '170 kg vs 200 kg; correctly rules out a prior balance drop.' };
    });
    await check('Inspection CSV bound to a different newly received lot', async () => {
      const target = await ok('/lots', { materialType: 'CI_SCRAP', receivedKg: 600 });
      const wrong = await ok('/lots', { materialType: 'CI_SCRAP', receivedKg: 700 });
      const path = await newHeat([{ lotId: target.lotId, kg: 300 }], 300);
      const rejected = await api('/gun/ingest-csv', { lotId: target.lotId, csv: `lot_id\n${wrong.lotId}` });
      assert.equal(rejected.status, 400);
      const pack = await dossier(path);
      assert(pack.diagnosis.evidence.some(item => item.data.kind === 'inspection_import_rejected' && item.data.code === 'LOT_MISMATCH' && item.data.lotId === target.lotId));
      assert.equal(pack.approval.state, 'NEEDS_EVIDENCE');
      return { result: 'PASS', detail: 'Lot mismatch tied to the affected lot; approval withheld.' };
    });
    await check('New DRI lot with no approved lab result', async () => {
      const lot = await ok('/lots', { materialType: 'DRI', receivedKg: 600 });
      const path = await newHeat([{ lotId: lot.lotId, kg: 350 }], 350);
      const pack = await dossier(path);
      assert(pack.diagnosis.evidence.some(item => item.data.kind === 'qa_missing' && item.data.lotId === lot.lotId));
      assert(pack.diagnosis.evidence.some(item => item.data.kind === 'lab_result_index' && item.data.resultsEntered === 0));
      const denied = await api(`${path}/remediation/${pack.packageId}/decision`, approve);
      assert.equal(denied.status, 409);
      return { result: 'PASS', detail: 'Missing QA corroborated by empty lab index; approval rejected.' };
    });
    await check('Dependency returns HTTP 429', async () => {
      const path = await cleanHeat();
      behavior = 'rate_limit';
      const pack = await dossier(path);
      const evidence = pack.diagnosis.evidence.find(item => item.data.kind === 'assessment_request_receipt');
      assert.equal(evidence.data.httpStatus, 429);
      assert.equal(pack.approval.state, 'NEEDS_EVIDENCE');
      assert.equal(evidence.data.outcome, 'RATE_LIMITED');
      assert.equal(evidence.data.retryAfterSeconds, 60);
      assert(pack.recommendation.actions.some(action => action.evidenceIds.includes(evidence.id) && /60 seconds/.test(action.recommendation)));
      return { result: 'PASS', detail: 'HOLD, cited Retry-After of 60 seconds, and targeted recovery.' };
    });
    await check('Unknown upstream gate failure class', async () => {
      const path = await cleanHeat();
      await ok(`${path}/gate-check`, {});
      const heat = store.heats.get(path.split('/').at(-1));
      heat.gate.decision = 'HOLD';
      heat.gate.checks.push({ id: 'unmapped_schema_event', status: 'FAIL', fact: 'upstream_schema_version' });
      const pack = await ok(`${path}/remediation`, {});
      assert.equal(pack.diagnosis.confidence, 'low');
      assert.equal(pack.approval.state, 'NEEDS_EVIDENCE');
      assert.equal(pack.diagnosis.causes.length, 0);
      assert(pack.diagnosis.evidence.some(item => item.data.kind === 'unsupported_gate_check'));
      assert.match(pack.recommendation.actions[0].recommendation, /failed-check ordinal/);
      return { result: 'PASS', detail: 'Sparse unknown signal gets a cited escalation and no invented cause or draft.' };
    });
    await check('Assessment returns a malformed nested driver', async () => {
      const path = await cleanHeat();
      behavior = 'null_driver';
      const result = await api(`${path}/gate-check`, {});
      const investigation = await ok(`${path}/investigation`);
      assert.equal(investigation.classification, 'incident');
      return { result: result.status === 200 && result.data?.decision === 'HOLD' ? 'PASS' : 'FAIL',
        status: result.status, recordedDecision: result.data?.decision ?? null, investigation: investigation.classification,
        detail: 'Expected the invalid dependency response to be recorded as a HOLD.' };
    });
    await check('Assessment returns a reversed probability interval', async () => {
      const path = await cleanHeat();
      behavior = 'reversed_band';
      const result = await api(`${path}/gate-check`, {});
      const investigation = await ok(`${path}/investigation`);
      assert.equal(investigation.classification, 'incident');
      return { result: result.status === 200 && result.data?.decision === 'HOLD' ? 'PASS' : 'FAIL',
        status: result.status, recordedDecision: result.data?.decision ?? null, investigation: investigation.classification,
        detail: 'The low bound exceeds the high bound, so this assessment should be rejected.' };
    });
    await check('Existing GO followed by a malformed assessment refresh', async () => {
      const path = await cleanHeat();
      const initial = await ok(`${path}/gate-check`, {});
      assert.equal(initial.decision, 'GO');
      behavior = 'null_driver';
      const refreshed = await api(`${path}/gate-check`, {});
      const current = await ok(path);
      assert.notEqual(current.gate.gateId, initial.gateId);
      return { result: refreshed.status === 200 && current.gate.decision === 'HOLD' ? 'PASS' : 'FAIL',
        refreshStatus: refreshed.status, retainedDecision: current.gate.decision,
        priorRecordRetained: current.gate.gateId === initial.gateId, markedStale: current.gate.stale };
    });
    console.log(JSON.stringify(results, null, 2));
    const passed = results.filter(item => item.result === 'PASS').length;
    console.log(`${passed}/${results.length} unseen incident checks passed.`);
    if (passed !== results.length || results.length !== 8) process.exitCode = 1;
  } finally {
    server?.close();
    assessor.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
