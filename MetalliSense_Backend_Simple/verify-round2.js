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

async function liveDemo(request) {
  const heat = '/heats/H-1053';
  await request(`${heat}/gate-check`, { body: { by: 'demo fixture' } });
  const pack = await request(`${heat}/remediation`, { body: {} });
  const url = `${heat}/remediation/${pack.packageId}`;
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
    const action = (await ask('Decision (approve, reject, return): ')).trim().toLowerCase();
    if (!action) return;
    if (!['approve', 'reject', 'return'].includes(action)) throw new Error('Choose approve, reject or return');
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
    res.writeHead(mode === 'unavailable' ? 503 : 200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(mode === 'contract' ? { privateDebug: 'untrusted dependency text', risk: 'unknown' }
      : { before_correction: { risk: 0.1, risk_band_p10_p90: [0.08, 0.15], drivers: [] } }));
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

    if (process.argv.includes('--demo')) return await liveDemo(request);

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
    assert.equal(pack.recommendation.draft.validation.status, 'LOCAL_CHECKS_PASSED');
    assert.equal(pack.recommendation.draft.validation.totalKg, pack.targetKg);
    assert.equal(pack.recommendation.draft.validation.externalRiskAssessment, 'NOT_RUN');
    assert(pack.impact.proposedStockDelta.some(line => line.lotId === 'PIG-1053' && line.afterKg === 0));
    assert(pack.diagnosis.evidence.some(item => item.data.element === 'Cu' && item.data.actual > item.data.limit));
    assert(pack.validationPlan.length && pack.rollback.length && pack.risks.length);
    const url = `${reviews}/${pack.packageId}`;
    assert.deepEqual(await request(`${url}/report?format=json`), pack);
    const report = await request(`${url}/report`, { markdown: true });
    for (const marker of ['PIG-1053', 'PENDING_REVIEW', 'Rollback', 'NOT_RUN']) assert(report.includes(marker));
    await request(`${url}/report?format=html`, { status: 400 });
    await request(`/heats/H-1051/remediation/${pack.packageId}`, { status: 404 });
    await request(`${url}/decision`, { body: review, status: 401, reviewerCredential: false });
    await request(`${url}/decision`, { body: { action: 'approve' }, status: 400 });
    const decision = await request(`${url}/decision`, { body: review });
    assert.equal(decision.approval.state, 'APPROVED_FOR_REVIEW_RECORD');
    assert.equal(decision.approval.executionAllowed, false);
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
    await request('/config', { method: 'PATCH', body: { sigmaBand: 2 } });
    store.heats.get('H-1053').gate.validUntil = new Date(0);
    await request(`${reviews}/${changedRules.packageId}/decision`, { body: review, status: 409 });
    console.log('PASS: stock, charge, rules and expiry changes invalidate pre-existing reviews.');

    const inspection = await request('/heats', { body: {
      grade: 'SG-IRON', targetKg: 1000, charge: [{ lotId: 'SCR-0913', kg: 1000 }],
    } });
    const inspectionUrl = `/heats/${inspection.heatId}`;
    const malformed = 'lot_id,device_id\nSCR-0913,"private upload text';
    await request('/gun/ingest-csv', { body: { lotId: 'SCR-0913', csv: malformed }, status: 400 });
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
    console.log('PASS: malformed inspection upload is linked to a missing inspection; approval is refused.');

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
    mode = 'contract';
    assert.equal((await request('/heats/H-1051/gate-check', { body: {} })).decision, 'HOLD');
    const contractBefore = JSON.stringify(store.snapshot());
    const invalidContract = await request('/heats/H-1051/remediation', { body: {} });
    assert(invalidContract.diagnosis.evidence.some(item => item.data.outcome === 'RESPONSE_CONTRACT' && item.data.httpStatus === 200));
    assert(!JSON.stringify(invalidContract).includes('untrusted dependency text'));
    assert(invalidContract.recommendation.actions.some(action => action.recommendation.includes('response schema')));
    await capture('assessment-response-contract', `/heats/H-1051/remediation/${invalidContract.packageId}`);
    assert.equal(JSON.stringify(store.snapshot()), contractBefore, 'Contract investigation changed foundry state');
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
