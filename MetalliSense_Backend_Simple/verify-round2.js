const assert = require('node:assert/strict');
const { once } = require('node:events');
const { createServer } = require('node:http');
const { randomUUID } = require('node:crypto');
const { createInterface } = require('node:readline');
const { mkdir, writeFile } = require('node:fs/promises');
const { join } = require('node:path');
const express = require('express');

async function listen(server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return `http://127.0.0.1:${server.address().port}`;
}

async function inspectionScenario(request) {
  const heat = await request('/heats', { body: {
    grade: 'SG-IRON', targetKg: 1000, charge: [{ lotId: 'SCR-0913', kg: 1000 }],
  } });
  await request('/gun/ingest-csv', { body: { lotId: 'SCR-0913', csv: 'lot_id,device_id\nSCR-0913,"private upload text' }, status: 400 });
  return `/heats/${heat.heatId}`;
}

async function inventoryScenario(request) {
  const template = await request('/heats/H-1051');
  const pig = template.charge.find(line => line.lotId.startsWith('PIG-'));
  const source = await request(`/lots/${pig.lotId}`);
  const lot = await request('/lots', { body: { materialType: 'PIG_IRON', receivedKg: pig.kg + 100, declared: source.lot.declared } });
  const heat = await request('/heats', { body: {
    grade: template.grade, targetKg: template.targetKg,
    charge: template.charge.map(line => line === pig ? { lotId: lot.lotId, kg: line.kg } : line),
  } });
  await request(`/lots/${lot.lotId}/adjust`, { body: { kg: -140, by: 'Demo stock clerk', reason: 'Private stock adjustment note' } });
  return `/heats/${heat.heatId}`;
}

async function schemaScenario(request, { grade = 'SG-IRON', reverse = false, simultaneous = false } = {}) {
  const store = require('./premeltGate/store');
  const { simulateSession, toCsv } = require('./premeltGate/gunSimulator');
  const lot = await request('/lots', { body: { materialType: 'CI_SCRAP', receivedKg: 650 } });
  const decoy = await request('/lots', { body: { materialType: 'STEEL_SCRAP', receivedKg: 800 } });
  const csv = toCsv(simulateSession(store.getLot(lot.lotId), { pieces: 15, surfacePrepared: true }).rows);
  const renamed = csv.replace(/^([^\r\n]*)/, header => header.replace(/\blot_id\b/, 'batch_id'));
  const uploads = [
    { lotId: lot.lotId, csv: renamed },
    { lotId: decoy.lotId, csv: 'lot_id,device_id\nunknown,"private decoy payload' },
  ];
  for (const body of reverse ? uploads.reverse() : uploads) await request('/gun/ingest-csv', { body, status: 400 });
  const charge = [{ lotId: lot.lotId, kg: 300 }];
  let shortLot;
  if (simultaneous) {
    shortLot = await request('/lots', { body: { materialType: 'PIG_IRON', receivedKg: 80 } });
    charge.push({ lotId: shortLot.lotId, kg: 120 });
  }
  const heat = await request('/heats', { body: { grade, charge, targetKg: simultaneous ? 420 : 300 } });
  return { heat: `/heats/${heat.heatId}`, lotId: lot.lotId, decoyId: decoy.lotId, shortLotId: shortLot?.lotId, csv, renamed };
}

async function liveDemo(request, scenario) {
  const scenarios = { charge: async () => '/heats/H-1053', inspection: inspectionScenario, inventory: inventoryScenario, schema: schemaScenario };
  if (!Object.hasOwn(scenarios, scenario)) throw new Error('Choose a demo scenario: charge, inspection, inventory, or schema');
  const fixture = await scenarios[scenario](request);
  const heat = typeof fixture === 'string' ? fixture : fixture.heat;
  await request(`${heat}/gate-check`, { body: { by: 'demo fixture' } });
  const pack = await request(`${heat}/remediation`, { body: {} });
  const url = `${heat}/remediation/${pack.packageId}`;
  if (scenario === 'schema') await request(`${url}/inspection-preview`, { body: { lotId: fixture.lotId, csv: fixture.csv } });
  console.log(await request(`${url}/report`, { markdown: true }));
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  const answers = terminal[Symbol.asyncIterator]();
  const ask = async (prompt) => {
    process.stdout.write(prompt);
    const answer = await answers.next();
    return answer.value ?? '';
  };
  try {
    console.log('The workflow is paused at human review. Press Enter to leave the package pending.');
    const allowed = pack.recommendation.draft ? ['approve', 'reject', 'return'] : ['reject', 'return'];
    const action = (await ask(`Decision (${allowed.join(', ')}): `)).trim().toLowerCase();
    if (!action) return;
    if (!allowed.includes(action)) throw new Error(`Choose ${allowed.join(' or ')}`);
    const reviewer = await ask('Reviewer name: ');
    const reason = await ask('Decision reason: ');
    const result = await request(`${url}/decision`, { body: { action, reviewer, reason } });
    const current = await request(heat);
    console.log(`${result.approval.state}. Live heat ${current.heatId}: ${current.gate.decision}. Applied changes: ${result.impact.changesApplied}.`);
  } finally {
    terminal.close();
  }
}

async function main() {
  let assessmentCalls = 0;
  let mode = 'healthy';
  const assessment = createServer((req, res) => {
    assessmentCalls += 1;
    req.resume();
    const headers = { 'Content-Type': 'application/json' };
    if (mode === 'rate_limited') headers['Retry-After'] = '45';
    res.writeHead(mode === 'unavailable' ? 503 : mode.startsWith('rate_limit') ? 429 : 200, headers);
    const risk = { risk: 0.1, risk_band_p10_p90: [0.08, 0.15], drivers: [] };
    const responses = {
      contract: { privateDebug: 'untrusted dependency text', risk: 'unknown' },
      null_driver: { before_correction: { ...risk, drivers: [null] } },
      reversed_band: { before_correction: { ...risk, risk_band_p10_p90: [0.9, 0.05] } },
      malformed_correction: { before_correction: risk, correction: { confidence: 0.9, recommended_additions: { C: 'unknown' } } },
      valid_correction: { before_correction: { ...risk, drivers: [{ element: 'C', value: 3.4, normal_mean: 3.5, impact: 0.12 }] },
        correction: { confidence: 0.9, recommended_additions: { C: 0.01 } }, after_correction: risk },
    };
    res.end(JSON.stringify(responses[mode] || { before_correction: risk }));
  });
  let backend;
  try {
    process.env.AGENT_SERVICE_URL = await listen(assessment);
    process.env.PREMELT_REVIEW_TOKEN = randomUUID();
    const store = require('./premeltGate/store');
    const app = express();
    app.use(express.json());
    app.use('/api/v2/premelt', require('./premeltGate/routes').router);
    backend = createServer(app);
    const base = `${await listen(backend)}/api/v2/premelt`;
    async function request(path, { body, method, status = 200, markdown = false, reviewerCredential = true } = {}) {
      const response = await fetch(base + path, {
        method: method || (body === undefined ? 'GET' : 'POST'),
        headers: {
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...(reviewerCredential && path.endsWith('/decision') ? { Authorization: `Bearer ${process.env.PREMELT_REVIEW_TOKEN}` } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      if (markdown) assert.match(response.headers.get('content-type'), /^text\/markdown/);
      const payload = markdown ? await response.text() : await response.json();
      assert.equal(response.status, status, `${path}: ${JSON.stringify(payload)}`);
      if (path.includes('/remediation')) assert.equal(response.headers.get('cache-control'), 'no-store');
      return payload.data ?? payload;
    }

    const demo = process.argv.find(argument => argument === '--demo' || argument.startsWith('--demo='));
    if (demo) return await liveDemo(request, demo.includes('=') ? demo.split('=')[1] : 'charge');

    const destination = process.argv.find(argument => argument.startsWith('--export='))?.slice('--export='.length);
    const examples = [];
    async function capture(name, url) {
      if (!destination) return;
      examples.push([`${name}.json`, JSON.stringify(await request(`${url}/report?format=json`), null, 2) + '\n'],
        [`${name}.md`, await request(`${url}/report`, { markdown: true })]);
    }

    const held = '/heats/H-1053';
    const reviews = `${held}/remediation`;
    const review = { action: 'approve', reviewer: 'Demo Engineer', reason: 'Reviewed the draft and evidence.' };
    await request(reviews, { body: {}, status: 409 });
    assert.equal((await request(`${held}/gate-check`, { body: {} })).decision, 'HOLD');
    const liveBefore = JSON.stringify(store.snapshot());
    const callsBefore = assessmentCalls;
    const [pack, samePack] = await Promise.all([request(reviews, { body: {} }), request(reviews, { body: {} })]);
    assert.equal(pack.packageId, samePack.packageId);
    assert.equal(pack.approval.state, 'PENDING_REVIEW');
    assert.equal(pack.outcomeSummary.approvalState, 'PENDING_REVIEW');
    assert.match(pack.outcomeSummary.validation, /residuals FAIL → PASS/);
    assert(pack.outcomeSummary.evidenceIds.every(id => pack.diagnosis.evidence.some(item => item.id === id)));
    assert.equal(pack.recommendation.draft.validation.status, 'LOCAL_CHECKS_PASSED');
    assert.equal(pack.recommendation.draft.validation.totalKg, pack.targetKg);
    assert.equal(pack.recommendation.draft.validation.externalRiskAssessment, 'NOT_RUN');
    const residual = pack.recommendation.draft.comparison.checks.find(check => check.id === 'residuals');
    assert.equal(residual.before, 'FAIL');
    assert.equal(residual.after, 'PASS');
    const copper = residual.metrics.find(item => item.element === 'Cu');
    assert(copper.beforePct > copper.maxPct && copper.afterPct < copper.maxPct);
    assert(pack.impact.proposedStockDelta.some(line => line.lotId === 'PIG-1053' && line.afterKg === 0));
    assert(pack.diagnosis.evidence.some(item => item.data.element === 'Cu' && item.data.actual > item.data.limit));
    assert(pack.validationPlan.length && pack.rollback.length && pack.risks.length);
    const url = `${reviews}/${pack.packageId}`;
    assert.deepEqual(await request(`${url}/report?format=json`), pack);
    const report = await request(`${url}/report`, { markdown: true });
    assert(report.includes('## Outcome summary') && report.indexOf('## Outcome summary') < report.indexOf('## Diagnosis and evidence'));
    for (const marker of ['PIG-1053', 'PENDING_REVIEW', 'Rollback', 'NOT_RUN']) assert(report.includes(marker));
    await request(`${url}/report?format=html`, { status: 400 });
    await request(`/heats/H-1051/remediation/${pack.packageId}`, { status: 404 });
    await request(`${url}/decision`, { body: review, status: 401, reviewerCredential: false });
    await request(`${url}/decision`, { body: { action: 'approve' }, status: 400 });
    const decision = await request(`${url}/decision`, { body: review });
    assert.equal(decision.approval.state, 'APPROVED_FOR_REVIEW_RECORD');
    assert.equal(decision.approval.executionAllowed, false);
    assert.equal(decision.outcomeSummary.approvalState, decision.approval.state);
    assert.equal(decision.outcomeSummary.recordedGate, 'HOLD');
    assert.equal(decision.outcomeSummary.changesApplied, false);
    assert.equal(decision.trace.at(-1).event, 'HUMAN_DECISION_RECORDED');
    assert.equal(decision.approval.decision.reasonRecorded, true);
    assert(!JSON.stringify(decision).includes(review.reviewer));
    assert(!JSON.stringify(decision).includes(review.reason));
    assert(!((await request(`${url}/report`, { markdown: true })).includes(review.reviewer)));
    await capture('charge-review', url);
    await request(`${url}/decision`, { body: review, status: 409 });
    await request(`${held}/start-melting`, { body: { operator: 'Demo Engineer' }, status: 423 });
    assert.equal(JSON.stringify(store.snapshot()), liveBefore, 'Review changed foundry state');
    assert.equal(assessmentCalls, callsBefore, 'Review called the assessment dependency');
    console.log('PASS: HOLD → evidence → local draft → Markdown/JSON → human decision; foundry state unchanged.');
    console.log(`H-1053: ${pack.recommendation.evaluated} candidate(s), ${pack.recommendation.draft.validation.totalKg} kg draft, 0 external review calls.`);

    await request(`${held}/gate-check`, { body: {} });
    const fresh = await request(reviews, { body: {} });
    const freshUrl = `${reviews}/${fresh.packageId}`;
    const draftLot = fresh.recommendation.draft.charge[0].lotId;
    store.addMovement({ lotId: draftLot, type: 'ADJUST', kg: -1, by: 'test stock movement' });
    assert.equal((await request(freshUrl)).current, false);
    await request(`${freshUrl}/decision`, { body: review, status: 409 });
    const revised = await request(reviews, { body: {} });
    assert.notEqual(revised.packageId, fresh.packageId);
    await request(`${held}/charge`, { method: 'PUT', body: { charge: [{ lotId: 'PIG-1053', kg: 999 }] } });
    await request(`${reviews}/${revised.packageId}/decision`, { body: review, status: 409 });
    await request(reviews, { body: {}, status: 409 });
    await request(`${held}/gate-check`, { body: {} });
    const changedRules = await request(reviews, { body: {} });
    const customConfig = { sigmaBand: 2.1 };
    await request('/config', { method: 'PATCH', body: customConfig });
    await request(`${reviews}/${changedRules.packageId}/decision`, { body: review, status: 409 });
    await request(reviews, { body: {}, status: 409 });
    assert.equal((await request(`${held}/investigation`)).classification, 'insufficient_evidence');
    await request('/config', { method: 'PATCH', body: { sigmaBand: 2 } });
    store.heats.get('H-1053').gate.validUntil = new Date(0);
    await request(`${reviews}/${changedRules.packageId}/decision`, { body: review, status: 409 });
    console.log('PASS: stock, charge, rules and expiry changes invalidate pre-existing reviews.');

    const inspectionUrl = await inspectionScenario(request);
    assert.equal((await request(`${inspectionUrl}/gate-check`, { body: {} })).decision, 'HOLD');
    const inspectionBefore = JSON.stringify(store.snapshot());
    const withGap = await request(`${inspectionUrl}/remediation`, { body: {} });
    assert.equal(withGap.approval.state, 'NEEDS_EVIDENCE');
    assert.equal(withGap.recommendation.draft, null);
    const source = withGap.diagnosis.evidence.find(item => item.data.kind === 'inspection_import_rejected');
    assert.equal(source.data.code, 'MALFORMED_CSV');
    assert.equal(source.data.lotId, 'SCR-0913');
    assert(withGap.diagnosis.causes.some(cause => cause.domain === 'Inspection ingestion' && cause.evidenceIds.includes(source.id)));
    assert(withGap.diagnosis.hypotheses.some(item => item.result === 'ruled_out' && item.statement.includes('accepted inspection')));
    assert(withGap.diagnosis.timeline.findIndex(item => item.evidenceId === source.id) <
      withGap.diagnosis.timeline.findIndex(item => item.evidenceId === 'E1'));
    assert(withGap.recommendation.actions.some(action => action.evidenceIds.includes(source.id) && action.rollback && action.validation));
    assert(!JSON.stringify(withGap).includes('private upload text'));
    const gapDecision = `${inspectionUrl}/remediation/${withGap.packageId}/decision`;
    await request(gapDecision, { body: review, status: 409 });
    assert.equal((await request(gapDecision, { body: { ...review, action: 'return' } })).approval.state, 'RETURNED');
    await capture('inspection-upload', `${inspectionUrl}/remediation/${withGap.packageId}`);
    assert.equal(JSON.stringify(store.snapshot()), inspectionBefore, 'Inspection review changed foundry state');
    const inspectionState = structuredClone(store.snapshot());
    try {
      const inspectionRecord = store.heats.get(inspectionUrl.split('/').at(-1)).gate;
      const inspectionCheck = inspectionRecord.checks.find(check => check.id === 'yard_inspection').details[0];
      const priorTime = new Date(inspectionCheck.checkedAt.getTime() - 1);
      const lateTime = new Date(inspectionCheck.checkedAt.getTime() + 1);
      // Inject source records to test reconciliation without mutating the original gate.
      const session = { sessionId: 'GUN-99999', lotId: inspectionCheck.lotId, startedAt: priorTime };
      store.sessions.add({ ...session, ingestedAt: lateTime });
      const afterRead = await request(`${inspectionUrl}/investigation`);
      assert.equal(afterRead.conflicts.length, 0);
      store.sessions.add({ ...session, ingestedAt: priorTime });
      const withConflict = await request(`${inspectionUrl}/investigation`);
      assert.equal(withConflict.confidence, 'moderate');
      assert(withConflict.conflicts.some(item => item.evidenceIds.length > 1));
      assert(!withConflict.causes.some(item => item.domain === 'Inspection ingestion'));
      assert.equal((await request(`${inspectionUrl}/gate-check`, { body: {} })).decision, 'HOLD');
      const incomplete = await request(`${inspectionUrl}/remediation`, { body: {} });
      assert(incomplete.diagnosis.evidence.some(item => item.data.kind === 'inspection_incomplete'));
      assert.equal(incomplete.approval.state, 'NEEDS_EVIDENCE');
    } finally {
      store.restore(inspectionState);
    }
    console.log('PASS: malformed inspection upload is linked to a missing inspection; approval is refused.');

    for (const options of [{}, { grade: 'GREY-IRON', reverse: true, simultaneous: true },
      { grade: 'LOW-CARBON-STEEL', reverse: false, simultaneous: true }]) {
      const fixture = await schemaScenario(request, options);
      assert.equal((await request(`${fixture.heat}/gate-check`, { body: {} })).decision, 'HOLD');
      const beforeSchemaReview = JSON.stringify(store.snapshot());
      const schemaPack = await request(`${fixture.heat}/remediation`, { body: {} });
      assert.equal(schemaPack.approval.state, 'NEEDS_EVIDENCE');
      const evidence = schemaPack.diagnosis.evidence.find(item => item.data.code === 'SCHEMA_MISSING_LOT_ID');
      assert.equal(evidence.data.lotId, fixture.lotId);
      assert.equal(evidence.data.missingRequiredColumn, 'lot_id');
      assert(schemaPack.diagnosis.causes.some(item => item.domain === 'Inspection data contract' && item.evidenceIds.includes(evidence.id)));
      assert(schemaPack.diagnosis.hypotheses.some(item => item.result === 'ruled_out' && item.statement.includes('accepted inspection')));
      assert(!JSON.stringify(schemaPack).includes(fixture.decoyId));
      assert(!JSON.stringify(schemaPack).includes('private decoy payload'));
      if (fixture.shortLotId) assert(schemaPack.diagnosis.evidence.some(item =>
        item.data.kind === 'stock_shortage' && item.data.lotId === fixture.shortLotId));
      const path = `${fixture.heat}/remediation/${schemaPack.packageId}`;
      await request(`${path}/inspection-preview`, { body: { lotId: fixture.lotId, csv: fixture.renamed }, status: 400 });
      await request(`${path}/inspection-preview`, { body: { lotId: fixture.decoyId, csv: fixture.csv }, status: 400 });
      const replay = await request(`${path}/inspection-preview`, { body: { lotId: fixture.lotId, csv: fixture.csv } });
      assert.equal(replay.recommendation.inspectionPreview.before.schema, 'FAIL');
      assert.equal(replay.recommendation.inspectionPreview.after.schema, 'PASS');
      assert.equal(replay.recommendation.inspectionPreview.after.changesApplied, false);
      assert.match(replay.outcomeSummary.validation, /schema FAIL → PASS in staging/);
      assert.equal(replay.outcomeSummary.approvalState, 'NEEDS_EVIDENCE');
      assert.equal(replay.approval.state, 'NEEDS_EVIDENCE');
      await request(`${path}/decision`, { body: review, status: 409 });
      assert.equal(JSON.stringify(store.snapshot()), beforeSchemaReview, 'Schema preview changed live foundry records');
      if (!options.grade) await capture('inspection-schema-change', path);
    }
    const healthyTemplate = await request('/heats/H-1051');
    const unaffected = await request('/heats', { body: { grade: healthyTemplate.grade, targetKg: healthyTemplate.targetKg,
      charge: healthyTemplate.charge } });
    assert.equal((await request(`/heats/${unaffected.heatId}/gate-check`, { body: {} })).decision, 'GO');
    const misleading = await request(`/heats/${unaffected.heatId}/investigation`);
    assert.equal(misleading.classification, 'false_alarm');
    assert.equal(misleading.causes.length, 0);
    console.log('PASS: schema drift through the live import route, varied grades and lot IDs, reordered decoy events, simultaneous shortages, and isolated before/after checks.');

    const inventoryUrl = await inventoryScenario(request);
    assert.equal((await request(`${inventoryUrl}/gate-check`, { body: {} })).decision, 'HOLD');
    const stockSnapshot = JSON.stringify(store.snapshot());
    const stockPack = await request(`${inventoryUrl}/remediation`, { body: {} });
    const movement = stockPack.diagnosis.evidence.find(item => item.data.kind === 'stock_threshold_crossing');
    assert.equal(movement.data.type, 'ADJUST');
    assert.equal(movement.data.changeKg, -140);
    assert(movement.data.beforeKg >= movement.data.requiredKg && movement.data.afterKg < movement.data.requiredKg);
    assert(stockPack.diagnosis.causes.some(item => item.domain === 'Stock movement' && item.evidenceIds.includes(movement.id)));
    assert(!JSON.stringify(stockPack).includes('Private stock adjustment note'));
    assert.equal(JSON.stringify(store.snapshot()), stockSnapshot, 'Inventory review changed foundry state');
    await capture('inventory-shortage', `${inventoryUrl}/remediation/${stockPack.packageId}`);
    assert.equal(stockPack.approval.state, 'PENDING_REVIEW');
    const inventoryGate = store.heats.get(inventoryUrl.split('/').at(-1)).gate;
    const movements = store.snapshot().movements;
    const lotId = movement.data.lotId;
    // Preserve the current balance while simulating a backfilled journal discrepancy.
    movements.push({ lotId, type: 'ADJUST', kg: 10, at: new Date(inventoryGate.at.getTime() - 1) },
      { lotId, type: 'ADJUST', kg: -10, at: new Date(inventoryGate.at.getTime() + 1) });
    try {
      const stockConflict = await request(`${inventoryUrl}/investigation`);
      assert.equal(stockConflict.confidence, 'moderate');
      assert(stockConflict.conflicts.some(item => item.statement.includes('movement history')));
      await request(`${inventoryUrl}/remediation/${stockPack.packageId}/decision`, { body: review, status: 409 });
      const withheld = await request(`${inventoryUrl}/remediation`, { body: {} });
      assert.notEqual(withheld.packageId, stockPack.packageId);
      assert.equal(withheld.approval.state, 'NEEDS_EVIDENCE');
    } finally {
      movements.splice(-2);
    }
    console.log('PASS: new inventory incident reconstructed from a ledger threshold crossing without exposing notes.');

    assert.equal((await request('/heats/H-1051/gate-check', { body: {} })).decision, 'GO');
    await request('/heats/H-1051/remediation', { body: {}, status: 409 });
    mode = 'unavailable';
    assert.equal((await request('/heats/H-1051/gate-check', { body: {} })).decision, 'HOLD');
    const unavailable = await request('/heats/H-1051/remediation', { body: {} });
    assert.equal(unavailable.recommendation.draft, null);
    assert(unavailable.diagnosis.evidence.some(item => item.data.kind === 'dependency_unavailable'));
    assert(unavailable.diagnosis.evidence.some(item => item.data.kind === 'assessment_request_receipt' && item.data.httpStatus === 503));
    const depDecision = `/heats/H-1051/remediation/${unavailable.packageId}/decision`;
    assert.equal((await request(depDecision, { body: { ...review, action: 'reject' } })).approval.state, 'REJECTED');
    for (const rateMode of ['rate_limited', 'rate_limit_no_header']) {
      mode = rateMode;
      assert.equal((await request('/heats/H-1051/gate-check', { body: {} })).decision, 'HOLD');
      const beforeRateReview = assessmentCalls;
      const ratePack = await request('/heats/H-1051/remediation', { body: {} });
      const rateEvidence = ratePack.diagnosis.evidence.find(item => item.data.outcome === 'RATE_LIMITED');
      assert.equal(rateEvidence.data.httpStatus, 429);
      assert.equal(rateEvidence.data.retryAfterSeconds, rateMode === 'rate_limited' ? 45 : undefined);
      assert.equal(ratePack.approval.state, 'NEEDS_EVIDENCE');
      const action = ratePack.recommendation.actions.find(item => item.evidenceIds.includes(rateEvidence.id));
      assert.match(action.recommendation, rateMode === 'rate_limited' ? /45 seconds/ : /confirm the service quota/i);
      await request(`/heats/H-1051/remediation/${ratePack.packageId}/decision`, { body: review, status: 409 });
      assert.equal(assessmentCalls, beforeRateReview, 'Rate-limit review retried the assessment');
    }
    mode = 'healthy';
    await request('/heats/H-1051/gate-check', { body: {} });
    // Synthetic source fixture for a new producer not registered in the check rules.
    const externalGate = store.heats.get('H-1051').gate;
    externalGate.decision = 'HOLD';
    const sourceCheck = { id: 'unmapped_schema_event', status: 'FAIL', fact: 'upstream_schema_version', summary: 'Private source text' };
    externalGate.checks.push(sourceCheck);
    const sparse = await request('/heats/H-1051/remediation', { body: {} });
    assert.equal(sparse.diagnosis.confidence, 'low');
    assert.equal(sparse.diagnosis.causes.length, 0);
    assert.equal(sparse.approval.state, 'NEEDS_EVIDENCE');
    assert(sparse.diagnosis.evidence.some(item => item.data.kind === 'unsupported_gate_check'));
    assert.match(sparse.recommendation.actions[0].recommendation, /failed-check ordinal/);
    assert(!JSON.stringify(sparse).includes('Private source text'));
    sourceCheck.diagnostics = { kind: 'schema_version', expected: 2, observed: 3 };
    const mismatch = await request('/heats/H-1051/remediation', { body: {} });
    const version = mismatch.diagnosis.evidence.find(item => item.data.kind === 'schema_version_mismatch');
    assert.equal(version.data.observed, 3);
    assert(mismatch.diagnosis.causes.some(item => item.domain === 'Data contract' && item.evidenceIds.includes(version.id)));
    assert.match(mismatch.recommendation.actions[0].recommendation, /version 3.*version 2/);
    await request(`/heats/H-1051/remediation/${mismatch.packageId}/decision`, { body: review, status: 409 });
    console.log('PASS: rate-limit recovery, unsupported check escalation, and typed schema mismatch diagnosis.');
    mode = 'contract';
    assert.equal((await request('/heats/H-1051/gate-check', { body: {} })).decision, 'HOLD');
    const contractBefore = JSON.stringify(store.snapshot());
    const invalidContract = await request('/heats/H-1051/remediation', { body: {} });
    assert(invalidContract.diagnosis.evidence.some(item => item.data.outcome === 'RESPONSE_CONTRACT' && item.data.httpStatus === 200));
    assert(!JSON.stringify(invalidContract).includes('untrusted dependency text'));
    assert(invalidContract.recommendation.actions.some(action => action.recommendation.includes('response schema')));
    await capture('assessment-response-contract', `/heats/H-1051/remediation/${invalidContract.packageId}`);
    assert.equal(JSON.stringify(store.snapshot()), contractBefore, 'Contract investigation changed foundry state');
    for (const scenario of ['null_driver', 'reversed_band', 'malformed_correction']) {
      mode = 'valid_correction';
      const prior = await request('/heats/H-1051/gate-check', { body: {} });
      assert.equal(prior.decision, 'GO');
      mode = scenario;
      const refreshed = await request('/heats/H-1051/gate-check', { body: {} });
      assert.equal(refreshed.decision, 'HOLD');
      assert.notEqual(refreshed.gateId, prior.gateId);
      assert.equal((await request('/heats/H-1051')).gate.gateId, refreshed.gateId);
      await request('/heats/H-1051/start-melting', { body: { operator: 'Demo Engineer' }, status: 423 });
      const report = await request('/heats/H-1051/remediation', { body: {} });
      assert.equal(report.approval.state, 'NEEDS_EVIDENCE');
      assert(report.diagnosis.evidence.some(item => item.data.outcome === 'RESPONSE_CONTRACT'));
    }
    await request('/config', { method: 'PATCH', body: { aiRequired: false } });
    assert.equal((await request('/heats/H-1051/gate-check', { body: {} })).decision, 'HOLD');
    await request('/config', { method: 'PATCH', body: { aiRequired: true } });
    console.log('PASS: malformed assessment responses replace the previous GO with a fresh HOLD.');
    await request('/demo/reset', { body: {} });
    await request(url, { status: 404 });
    console.log('PASS: healthy gate, failed dependency, human rejection and demo reset.');
    if (destination) {
      await mkdir(destination, { recursive: true });
      await Promise.all(examples.map(([name, content]) => writeFile(join(destination, name), content, 'utf8')));
      console.log(`Wrote ${examples.length} sanitized reports to ${destination}`);
    }
  } finally {
    if (backend) backend.close();
    assessment.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
