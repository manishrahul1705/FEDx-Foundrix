const { randomUUID } = require('node:crypto');
const store = require('./store');
const gate = require('./gateEngine');
const { investigateHeat } = require('./incidentInvestigation');
const { previewCsv } = require('./gunIngest');

const packages = new Map();
const MAX_PACKAGES = 250;
const MAX_TEMPLATES = 12;
const MAX_SUBSTITUTIONS = 12;
const MAX_LINES = 50;
const needsEvidence = new Set(['inspection_missing', 'inspection_incomplete', 'qa_missing', 'dependency_unavailable', 'risk_assessment', 'schema_version_mismatch']);
const error = (status, message) => Object.assign(new Error(message), { status });
store.onSeed(() => packages.clear());

function investigationFor(heat) {
  return investigateHeat(heat, { stale: gate.gateEvidenceIsStale(heat) });
}

function scaleCharge(template, targetKg) {
  const total = template.reduce((sum, line) => sum + line.kg, 0);
  if (!Number.isFinite(total) || total <= 0) return [];
  // Allocate the target in tenths of a kg. Put rounding residue on the largest lot.
  const lines = [...template].sort((a, b) => b.kg - a.kg || a.lotId.localeCompare(b.lotId));
  const units = Math.round(targetKg * 10);
  const draft = lines.map(({ lotId, kg }) => ({ lotId, units: Math.round(kg / total * units) }));
  draft[0].units += units - draft.reduce((sum, line) => sum + line.units, 0);
  return draft.map(({ lotId, units: mass }) => ({ lotId, kg: mass / 10 }));
}

function compareCharge(original, draft) {
  const before = new Map(original.map(({ lotId, kg }) => [lotId, kg]));
  const after = new Map(draft.map(({ lotId, kg }) => [lotId, kg]));
  return [...new Set([...before.keys(), ...after.keys()])].sort().map(lotId => ({
    lotId, beforeKg: before.get(lotId) ?? 0, afterKg: after.get(lotId) ?? 0,
  })).filter(({ beforeKg, afterKg }) => beforeKg !== afterKg);
}

function preview(heat, charge) {
  const { checks, prediction, totalKg } = gate.evaluateCharge({ ...heat, charge });
  return {
    status: prediction && checks.every(({ status }) => status === 'PASS' || status === 'SKIP')
      ? 'LOCAL_CHECKS_PASSED' : 'LOCAL_CHECKS_UNRESOLVED',
    totalKg: Math.round(totalKg * 10) / 10,
    checks: checks.map(({ id, status, details }) => ({
      id, status,
      limits: details.filter(item => item.element).map(({ element, value, sigma, min, max, status }) =>
        ({ element, predictedPct: value, sigmaPct: sigma, minPct: min, maxPct: max, status })),
    })),
    externalRiskAssessment: 'NOT_RUN',
    physicalValidation: 'PENDING',
  };
}

function compareValidation(before, after) {
  const baseline = new Map(before.checks.map(check => [check.id, check]));
  return { basis: 'same_local_checks', beforeStatus: before.status, afterStatus: after.status,
    checks: after.checks.map(check => {
      const prior = baseline.get(check.id);
      return { id: check.id, before: prior?.status ?? 'NOT_RUN', after: check.status,
        metrics: check.limits.map(limit => ({ element: limit.element,
          beforePct: prior?.limits.find(item => item.element === limit.element)?.predictedPct ?? null,
          afterPct: limit.predictedPct, minPct: limit.minPct, maxPct: limit.maxPct })) };
    }),
    remaining: ['Independent risk assessment', 'Physical verification and reviewer confirmation of current lot availability'] };
}

function candidatesFor(heat, implicated) {
  const candidates = [];
  for (const { lotId, kg } of heat.charge.filter(line => implicated.has(line.lotId))) {
    if (candidates.length >= MAX_SUBSTITUTIONS) break;
    const source = store.getLot(lotId);
    if (!source) continue;
    const matches = store.listLots().filter(lot => !lot.history && lot.status === 'RELEASED' &&
      lot.materialType === source.materialType && lot.alloyName === source.alloyName &&
      !heat.charge.some(line => line.lotId === lot.lotId) && store.availableKg(lot.lotId) >= kg);
    for (const lot of matches.slice(0, MAX_SUBSTITUTIONS - candidates.length)) {
      candidates.push({ source: { type: 'same_material_substitution' },
        charge: heat.charge.map(line => line.lotId === lotId ? { lotId: lot.lotId, kg } : { ...line }) });
    }
  }
  const templates = store.heats.list().filter(other => other !== heat && other.grade === heat.grade &&
    other.status === 'PLANNED' && !other.history && other.charge.length && other.charge.length <= MAX_LINES);
  for (const other of templates.slice(0, MAX_TEMPLATES)) {
    candidates.push({ source: { type: 'same_grade_template', heatId: other.heatId },
      charge: scaleCharge(other.charge, heat.targetKg) });
  }
  return candidates;
}

function propose(heat, diagnosis) {
  const findings = diagnosis.evidence.map(item => item.data);
  const blocked = diagnosis.confidence !== 'high' || findings.some(item => needsEvidence.has(item.kind));
  if (blocked || !Number.isFinite(heat.targetKg) || heat.charge.length > MAX_LINES) {
    const actions = [];
    const imports = diagnosis.evidence.filter(({ data }) => data.kind === 'inspection_import_rejected');
    for (const { id, data } of imports) actions.push({ owner: 'Yard data steward', evidenceIds: [id],
      recommendation: data.code === 'LOT_MISMATCH' ? 'Reconcile the export lot identifier with the selected lot in a staging copy.'
        : data.code === 'SCHEMA_MISSING_LOT_ID' ? 'Confirm the exporter mapping with the source owner and supply a staging export with the required lot_id column.'
          : 'Obtain a corrected device export and validate its CSV structure in staging.',
      impact: 'Restores the evidence path for the affected inspection.',
      risk: 'A corrected file could still carry readings from the wrong lot or incomplete measurements.',
      validation: 'Confirm the lot identifier, required columns, and a single complete session in staging before requesting review.',
      rollback: 'Discard the staged export and keep the charge on HOLD.' });
    const receipt = diagnosis.evidence.find(({ data }) => data.kind === 'assessment_request_receipt');
    if (receipt?.data.outcome === 'RATE_LIMITED') {
      const wait = receipt.data.retryAfterSeconds;
      actions.push({ owner: 'Assessment service owner', evidenceIds: [receipt.id],
        recommendation: Number.isInteger(wait)
          ? `Honor the recorded Retry-After of ${wait} seconds from the response and have the service owner check quota before a controlled retry.`
          : 'Confirm the service quota and retry window with the service owner before a controlled retry.',
        impact: 'Restores assessment availability without adding load during throttling.',
        risk: 'Repeated retries can prolong rate limiting and affect other callers.',
        validation: 'After the retry window, make one reviewer-authorized test request and verify a valid assessment before rerunning the gate.',
        rollback: 'Stop retrying if throttling persists and keep the current HOLD.' });
    } else if (receipt) actions.push({ owner: 'Assessment service owner', evidenceIds: [receipt.id],
      recommendation: receipt.data.outcome === 'RESPONSE_CONTRACT' ? 'Compare the deployed response schema against the consumer contract in staging.'
        : 'Correlate the timed request receipt with service health and deployment records before choosing a repair.',
      impact: 'Restores the ability to obtain an assessment for the blocked workflow.',
      risk: 'An apparent recovery can hide repeated failures or invalid risk values.',
      validation: 'Replay a synthetic request in staging and confirm the expected schema, bounded risk values, and stable latency.',
      rollback: 'Discard the staged candidate and retain the current fail-safe HOLD.' });
    for (const { id, data } of diagnosis.evidence.filter(item =>
      ['schema_version_mismatch', 'unsupported_gate_check'].includes(item.data.kind))) {
      const mismatch = data.kind === 'schema_version_mismatch';
      actions.push({ owner: 'Upstream data owner', evidenceIds: [id],
        recommendation: mismatch ? `Compare upstream schema version ${data.observed} against the expected version ${data.expected} in staging.`
          : 'Use the gate ID and failed-check ordinal to obtain the upstream event type, component identifier, and timestamped diagnostic record.',
        impact: 'Establishes which upstream evidence must be corrected or supplied before review.',
        risk: 'Changing assumptions before verifying the source could hide a second failure.',
        validation: mismatch ? 'Replay a compatible synthetic record in staging and verify that the contract check passes.'
          : 'Match the diagnostic record to the affected gate check and verify the source event independently.',
        rollback: 'Discard any staged change and keep the original HOLD.' });
    }
    if (!actions.length) actions.push({ owner: 'Foundry data owner',
      evidenceIds: [...new Set([...diagnosis.conflicts, ...diagnosis.causes].flatMap(item => item.evidenceIds))],
      recommendation: 'Reconcile the source evidence identified by the diagnosis and request a fresh gate result.',
      impact: 'Re-establishes whether the current charge can be reviewed.', risk: 'The source evidence may remain incomplete.',
      validation: 'Confirm each missing record and its association with the affected heat or lot.', rollback: 'Keep the existing HOLD.' });
    return { evaluated: 0, draft: null, actions, reason: 'Resolve the missing evidence or failed assessment before proposing a charge revision.' };
  }
  const implicated = new Set(findings.flatMap(item => [item.lotId, ...(item.contributors || []).map(lot => lot.lotId)].filter(Boolean)));
  const evaluated = [];
  const seen = new Set();
  for (const candidate of candidatesFor(heat, implicated)) {
    if (!candidate.charge.length || candidate.charge.some(({ kg }) => !(kg > 0) || !Number.isFinite(kg))) continue;
    const changes = compareCharge(heat.charge, candidate.charge);
    const fingerprint = gate.fingerprint({ ...heat, charge: candidate.charge });
    if (!changes.length || seen.has(fingerprint)) continue;
    seen.add(fingerprint);
    const result = preview(heat, candidate.charge);
    evaluated.push({ ...candidate, changes, validation: result });
  }
  const passing = evaluated.filter(draft => draft.validation.status === 'LOCAL_CHECKS_PASSED');
  passing.sort((a, b) => a.changes.length - b.changes.length ||
    a.changes.reduce((sum, line) => sum + Math.abs(line.afterKg - line.beforeKg), 0) -
    b.changes.reduce((sum, line) => sum + Math.abs(line.afterKg - line.beforeKg), 0));
  const draft = passing[0] ?? null;
  if (draft) draft.comparison = compareValidation(preview(heat, heat.charge), draft.validation);
  return { evaluated: evaluated.length, draft,
    reason: passing.length ? 'Draft passed the available local checks. Review the remaining validation before any operational decision.'
      : 'No candidate passed the local checks. Keep the current HOLD and ask an engineer for a charge review.',
    candidateResults: evaluated.map(({ source, validation }) => ({ source, status: validation.status,
      unresolvedChecks: validation.checks.filter(check => ['WARN', 'FAIL'].includes(check.status)).map(check => check.id) })),
  };
}

function freshness(heat, charge) {
  const ids = [...new Set([...heat.charge, ...charge].map(line => line.lotId))].sort();
  return JSON.stringify({ original: gate.fingerprint(heat), draft: gate.fingerprint({ ...heat, charge }),
    stock: ids.map(id => store.availableKg(id)), rules: gate.rulesFingerprint(heat.grade) });
}

function isCurrent(record) {
  const heat = store.heats.get(record.heatId);
  const { draft } = record.recommendation;
  const expires = Date.parse(record.expiresAt);
  return heat?.status === 'PLANNED' && heat.gate === record.gate && heat.gate.decision === 'HOLD' &&
    new Date(heat.gate.validUntil).getTime() === expires && Date.now() < expires &&
    freshness(heat, draft?.charge || []) === record.snapshot;
}

function summarizeOutcome(record) {
  const { diagnosis, recommendation, approval, impact } = record;
  const leading = [...diagnosis.causes].sort((a, b) => b.evidenceIds.length - a.evidenceIds.length).slice(0, 2);
  const causes = leading.map(({ statement, evidenceIds }) => ({ statement, evidenceIds }));
  const escalation = recommendation.actions?.[0];
  const { draft, inspectionPreview } = recommendation;
  const priority = ['FAIL', 'WARN', 'SKIP', 'NOT_RUN', 'PASS'];
  const changedChecks = draft?.comparison?.checks.filter(check => check.before !== check.after)
    .sort((a, b) => priority.indexOf(a.before) - priority.indexOf(b.before)).slice(0, 3) ?? [];
  let validation = recommendation.evaluated ? 'No candidate passed local validation.' : 'No charge draft was evaluated.';
  if (inspectionPreview) validation = `Inspection schema ${inspectionPreview.before.schema} → ${inspectionPreview.after.schema} in staging (${inspectionPreview.evidenceId}).`;
  else if (draft) validation = changedChecks.length ? changedChecks.map(check => `${check.id} ${check.before} → ${check.after}`).join(', ')
    : draft.validation.status;
  return {
    causes,
    evidenceIds: [...new Set(causes.length ? causes.flatMap(cause => cause.evidenceIds) : escalation?.evidenceIds ?? [])],
    confidence: diagnosis.confidence,
    recommendation: draft ? recommendation.reason : escalation?.recommendation ?? recommendation.reason,
    validation,
    remaining: (inspectionPreview?.remaining ?? draft?.comparison?.remaining ?? record.validationPlan).slice(0, 2),
    approvalState: approval.state,
    recordedGate: impact.recordedGate,
    changesApplied: impact.changesApplied,
  };
}

function view(record) {
  const { gate: _gate, snapshot: _snapshot, ...publicRecord } = record;
  const { decision, ...approval } = record.approval;
  return structuredClone({ ...publicRecord, outcomeSummary: summarizeOutcome(record), approval: { ...approval, decision: decision && {
    action: decision.action, at: decision.at, reviewerRef: 'reviewer-1', reasonRecorded: true,
  } }, current: isCurrent(record) });
}

function find(heatId, packageId) {
  const record = packages.get(packageId);
  if (!record || record.heatId !== heatId) throw error(404, 'Approval package not found');
  return record;
}

function validateInspection(heatId, packageId, { csv, expectedLotId }) {
  const record = find(heatId, packageId);
  if (!isCurrent(record)) throw error(409, 'The package is stale. Run a fresh gate check and regenerate it.');
  if (record.approval.decision) throw error(409, 'The human decision is already recorded');
  const evidence = record.diagnosis.evidence.find(item => item.data.kind === 'inspection_import_rejected' &&
    item.data.code === 'SCHEMA_MISSING_LOT_ID' && item.data.lotId === expectedLotId);
  if (!evidence) throw error(400, 'Select the affected lot from this package’s inspection schema evidence');
  const after = previewCsv(csv, expectedLotId);
  record.recommendation.inspectionPreview = { evidenceId: evidence.id,
    before: { schema: 'FAIL', missingRequiredColumn: evidence.data.missingRequiredColumn }, after,
    remaining: ['Verify the staged export against the source readings', 'Have the yard data owner review the actual inspection and obtain a fresh gate result'] };
  return view(record);
}

function create(heatId) {
  const heat = store.heats.get(heatId);
  if (!heat) throw error(404, 'Heat not found');
  const diagnosis = investigationFor(heat);
  if (diagnosis.classification !== 'incident') throw error(409, 'A current HOLD is required to create an approval package');
  const existing = [...packages.values()].find(record => record.heatId === heatId && isCurrent(record) &&
    record.diagnosis.confidence === diagnosis.confidence && record.diagnosis.conflicts.length === diagnosis.conflicts.length);
  if (existing) return view(existing);
  if (packages.size >= MAX_PACKAGES) {
    const inactive = [...packages.values()].find(record => !isCurrent(record));
    if (!inactive) throw error(503, 'Approval package capacity reached');
    packages.delete(inactive.packageId);
  }
  const recommendation = propose(heat, diagnosis);
  const { draft } = recommendation;
  const createdAt = new Date().toISOString();
  const record = {
    packageId: randomUUID(), heatId, gateId: heat.gate.gateId, grade: heat.grade, targetKg: heat.targetKg,
    createdAt, expiresAt: new Date(heat.gate.validUntil).toISOString(),
    gate: heat.gate, snapshot: freshness(heat, draft?.charge || []),
    diagnosis, recommendation,
    impact: { heatId, recordedGate: heat.gate.decision, proposedStockDelta: draft?.changes ?? [],
      stockReserved: false, changesApplied: false },
    risks: [
      'Predicted chemistry depends on lot inputs and recovery assumptions.',
      'Stock availability is a point-in-time check and does not reserve material.',
      'An external risk assessment and physical validation remain pending.',
    ],
    validationPlan: draft ? [
      'Compare the proposed lots, masses and local check results against the recorded HOLD.',
      'Confirm the lot identities, inspection and QA records, and current stock availability.',
      'Review the current grade limits and obtain an independent chemistry and risk assessment before any separately authorized plant workflow.',
    ] : ['Resolve the evidence gaps with the source owner, obtain a new gate result, and regenerate the package.'],
    rollback: [
      'Reject or return the package to discard the draft. The original charge and HOLD remain in place.',
      'If the source state changes, run a fresh gate check and regenerate the package.',
    ],
    approval: { state: draft ? 'PENDING_REVIEW' : 'NEEDS_EVIDENCE', decision: null,
      executionAllowed: false, identityMode: 'local_demo_self_attested' },
    trace: [
      { at: createdAt, event: 'DIAGNOSIS_CAPTURED', gateId: heat.gate.gateId },
      { at: createdAt, event: 'DRAFT_VALIDATION', evaluated: recommendation.evaluated, result: draft?.validation.status ?? 'WITHHELD' },
      { at: createdAt, event: 'STOPPED_AT_REVIEW', state: draft ? 'PENDING_REVIEW' : 'NEEDS_EVIDENCE' },
    ],
    usage: { externalCalls: 0, modelTokens: 0, candidatePreviews: recommendation.evaluated },
  };
  packages.set(record.packageId, record);
  return view(record);
}

function decide(heatId, packageId, body = {}) {
  const record = find(heatId, packageId);
  const { action, reviewer, reason } = body || {};
  if (!['approve', 'reject', 'return'].includes(action) ||
      typeof reviewer !== 'string' || !reviewer.trim() || reviewer.length > 80 ||
      typeof reason !== 'string' || !reason.trim() || reason.length > 500 || /[\x00-\x1f\x7f]/.test(reviewer + reason)) {
    throw error(400, 'Provide approve, reject or return, a reviewer name, and a single-line reason');
  }
  if (!isCurrent(record)) throw error(409, 'The package is stale. Run a fresh gate check and regenerate it.');
  if (record.approval.decision) throw error(409, 'The human decision is already recorded');
  const draft = record.recommendation.draft;
  const heat = store.heats.get(heatId);
  if (action === 'approve' && (!draft || investigationFor(heat).confidence !== 'high' ||
      preview(heat, draft.charge).status !== 'LOCAL_CHECKS_PASSED')) {
    throw error(409, 'Approval requires a current draft that passes all local checks');
  }
  const at = new Date().toISOString();
  const states = { approve: 'APPROVED_FOR_REVIEW_RECORD', reject: 'REJECTED', return: 'RETURNED' };
  record.approval.state = states[action];
  record.approval.decision = { action, reviewer: reviewer.trim(), reason: reason.trim(), at };
  record.trace.push({ at, event: 'HUMAN_DECISION_RECORDED', action, state: states[action] });
  return view(record);
}

function renderReport(record) {
  const escape = value => String(value ?? '').replace(/[&<>]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[ch])
    .replace(/[\\`*\[\]]/g, '\\$&').replace(/[\r\n]/g, ' ');
  const bullets = items => items.map(item => `- ${escape(item)}`);
  const { diagnosis, recommendation, approval, impact } = record;
  const outcome = record.outcomeSummary ?? summarizeOutcome(record);
  const { draft } = recommendation;
  const lines = [
    `# MetalliSense approval package ${record.packageId}`, '',
    `Heat **${escape(record.heatId)}**, grade **${escape(record.grade)}**, target **${record.targetKg} kg**.`,
    `Gate **${escape(record.gateId)}** · **${impact.recordedGate}** · Review **${approval.state}**.`,
    `Package current: **${record.current ? 'yes' : 'no'}**. Created ${record.createdAt}. Expires ${record.expiresAt}.`,
    '', '## Outcome summary', '',
    ...bullets([`Cause (${outcome.confidence} confidence): ${outcome.causes.map(item => item.statement).join(' ') || 'Cause unresolved.'}`,
      `Evidence: ${outcome.evidenceIds.join(', ') || 'See the evidence gaps below.'}`,
      `Proposed next step: ${outcome.recommendation}`, `Validation: ${outcome.validation}`,
      `Still required: ${outcome.remaining.join(' · ')}`,
      `Review: ${outcome.approvalState}. Recorded gate: ${outcome.recordedGate}. Changes applied: ${outcome.changesApplied ? 'yes' : 'no'}.`]),
    '', '## Diagnosis and evidence', '',
    `${diagnosis.classification} · ${diagnosis.severity} severity · ${diagnosis.confidence} confidence`, '',
    ...bullets(diagnosis.causes.map(cause => `${cause.domain}: ${cause.statement} (${cause.evidenceIds.join(', ')})`)),
    ...bullets(diagnosis.evidence.map(item => `${item.id} | ${item.source} | ${new Date(item.at).toISOString()} | ${JSON.stringify(item.data)}`)),
    ...bullets(diagnosis.gaps), '', '## Recommendation and impact', '', escape(recommendation.reason),
    `Candidates checked: ${recommendation.evaluated}. Stock reserved: no. Changes applied: no.`,
  ];
  for (const action of recommendation.actions || []) lines.push('', `**${escape(action.owner)}** (${escape(action.evidenceIds.join(', '))})`,
    ...bullets([action.recommendation, `Impact: ${action.impact}`, `Risk: ${action.risk}`,
      `Validation: ${action.validation}`, `Rollback: ${action.rollback}`]));
  const inspection = recommendation.inspectionPreview;
  if (inspection) lines.push('', '## Inspection before and after', '',
    `Before: ${inspection.before.schema} (${inspection.evidenceId}). After staged replay: ${inspection.after.schema}; screening ${escape(inspection.after.screening)}.`,
    'Live inspection and lot release remain unchanged.', ...bullets(inspection.remaining));
  if (draft) lines.push('', `Draft source: ${escape(draft.source.type)} ${escape(draft.source.heatId)}`.trimEnd(),
    ...bullets(draft.changes.map(change => `${change.lotId}: ${change.beforeKg} kg → ${change.afterKg} kg`)),
    '', '## Validation preview', '',
    `Local result: ${draft.validation.status}. External risk: ${draft.validation.externalRiskAssessment}. Physical validation: ${draft.validation.physicalValidation}.`,
    ...bullets(draft.validation.checks.flatMap(check => [`${check.id}: ${check.status}`,
      ...check.limits.map(limit => `${limit.element}: ${limit.predictedPct}% predicted, ${limit.minPct === undefined ? 'max ' : `${limit.minPct}% to `}${limit.maxPct}% (${limit.status})`)])));
  if (draft?.comparison) lines.push('', '## Charge before and after', '',
    ...bullets(draft.comparison.checks.flatMap(check => [`${check.id}: ${check.before} → ${check.after}`,
      ...check.metrics.map(({ element, beforePct, afterPct }) => `${element}: ${beforePct ?? 'unavailable'}% → ${afterPct}% predicted`)])),
    ...bullets(draft.comparison.remaining));
  lines.push('', '## Remaining validation', '', ...bullets(record.validationPlan),
    '', '## Risks', '', ...bullets(record.risks), '', '## Rollback', '', ...bullets(record.rollback),
    '', '## Human review', '', 'Execution permission: none. Reviewer identity: self-attested for the local demo.',
    ...(approval.decision ? bullets([`${approval.decision.at} | ${approval.decision.reviewerRef} | ${approval.decision.action} | reason recorded privately`]) : []),
    '', '## Hypotheses tested', '', ...bullets(diagnosis.hypotheses.map(item => `${item.result}: ${item.statement} (${item.evidenceIds.join(', ')})`)),
    ...(diagnosis.conflicts.length ? ['', '## Conflicting evidence', '',
      ...bullets(diagnosis.conflicts.map(item => `${item.statement} (${item.evidenceIds.join(', ')})`))] : []),
    '', '## Timeline', '', ...bullets(diagnosis.timeline.map(item => `${new Date(item.at).toISOString()} | ${item.evidenceId} | ${item.source}`)),
    '', '## Trace and usage', '', ...bullets(diagnosis.trace.map(step => `${step.read}: ${step.status} (${step.evidenceIds.join(', ')})`)),
    ...bullets(record.trace.map(entry => `${entry.at} | ${entry.event} | ${entry.state ?? entry.result ?? entry.gateId}`)),
    `External calls: ${record.usage.externalCalls}. Model tokens: ${record.usage.modelTokens}.`, '');
  return lines.join('\n');
}

module.exports = { create, get: (heatId, packageId) => view(find(heatId, packageId)), decide, validateInspection, renderReport };
