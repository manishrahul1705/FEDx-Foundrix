const { sourceReaders, time } = require('./investigationSources');
const LOT_STATES = new Set(['AWAITING_QA', 'PROVISIONAL', 'QUARANTINED', 'REJECTED', 'CONSUMED']);
const CHEMISTRY = new Set(['C', 'Si', 'Mn', 'P', 'S', 'Cu', 'Cr', 'Ni', 'Mo', 'Sn']);
const BLOCKERS = {
  lot_missing: ['Material records', 'A charge lot was missing from the stock ledger.'],
  restricted_share: ['Material release', 'A restricted lot exceeded its permitted charge share.'],
  lot_status: ['Material release', 'The lot was ineligible for charging at the recorded gate check.'],
  stock_shortage: ['Inventory', 'The requested mass exceeded the available stock.'],
  inspection_missing: ['Yard inspection', 'The gate found no handheld inspection for a required lot.'],
  inspection_incomplete: ['Yard inspection', 'The recorded handheld inspection lacked a usable screening result.'],
  inspection_result: ['Yard inspection', 'The recorded handheld inspection blocked the lot.'],
  qa_missing: ['Lab quality', 'The gate found no approved lab result for a required lot.'],
  dependency_unavailable: ['Service dependency', 'The configured risk assessment dependency did not return a usable result.'],
  risk_assessment: ['Risk assessment', 'The assessed risk met or exceeded the configured hold threshold.'],
  empty_charge: ['Charge planning', 'The recorded charge had no positive mass.'],
  chemistry: ['Chemistry prediction', 'The predicted concentration exceeded the recorded grade limit.'],
};
const CHECKS = Object.freeze({
  charge_weight: ['empty_charge'],
  lot_status: ['lot_missing', 'lot_status', 'restricted_share'],
  stock: ['stock_shortage'],
  yard_inspection: ['inspection_missing', 'inspection_incomplete', 'inspection_result'],
  dri_quality: ['qa_missing'],
  spec_prediction: ['chemistry'],
  residuals: ['chemistry'],
  ai_assessment: ['dependency_unavailable', 'risk_assessment'],
});

// Only generated record IDs and typed fields enter the dossier. Gate notes, raw
// errors, personnel, lot descriptions, and supplier records stay out of it.
function projectFinding(check, detail) {
  const chemistry = ['spec_prediction', 'residuals'].includes(check.id);
  const kind = chemistry ? 'chemistry' : detail.fact;
  if (!Object.hasOwn(CHECKS, check.id) || !CHECKS[check.id].includes(kind)) return null;
  const observation = { kind };
  if (typeof detail.lotId === 'string' && /^[A-Z]{2,8}-\d{3,10}$/.test(detail.lotId)) {
    observation.lotId = detail.lotId;
  }
  if (LOT_STATES.has(detail.lotStatus)) observation.lotStatus = detail.lotStatus;
  if (typeof detail.sessionId === 'string' && /^GUN-\d{3,10}$/.test(detail.sessionId)) {
    observation.sessionId = detail.sessionId;
  }
  const actual = chemistry ? detail.value : detail.actual;
  const limit = chemistry ? detail.max : detail.limit;
  if (chemistry || ['restricted_share', 'stock_shortage', 'risk_assessment'].includes(kind)) {
    if (!Number.isFinite(actual) || !Number.isFinite(limit)) return null;
    const supportsClaim = kind === 'stock_shortage' ? actual < limit
      : kind === 'risk_assessment' ? actual >= limit : actual > limit;
    if (!supportsClaim) return null;
    observation.actual = actual;
    observation.limit = limit;
  }
  if (chemistry) {
    if (!CHEMISTRY.has(detail.element)) return null;
    observation.element = detail.element;
    observation.basis = 'prediction';
  }
  if (kind === 'lot_status' && !observation.lotStatus) return null;
  return observation;
}

function investigateHeat(heat, { stale = false, now = Date.now(), readers = sourceReaders } = {}) {
  const evidence = [];
  const trace = [];
  const causes = [];
  const gaps = [];
  const hypotheses = [];
  const conflicts = [];
  const domains = new Set();
  const gate = heat.gate;
  const heatId = heat.heatId;
  const signal = { heatId, gateId: gate?.gateId ?? null, observedAt: gate?.at ?? null };
  const record = (path, data, at = signal.observedAt) => {
    const id = `E${evidence.length + 1}`;
    evidence.push({ id, source: `premelt/heats/${heatId}/${path}`, at, data });
    return id;
  };
  const finish = (classification, severity, confidence) => ({
    signal, classification, severity, confidence, domains: [...domains], causes, hypotheses, conflicts, gaps, evidence, trace,
    timeline: evidence.filter(item => Number.isFinite(time(item.at))).map(({ id, source, at }) => ({ evidenceId: id, source, at }))
      .sort((a, b) => time(a.at) - time(b.at)),
    usage: { strategy: 'bounded evidence-driven investigation', externalCalls: 0, modelTokens: 0, evidenceReads: trace.length },
  });
  if (!gate) {
    gaps.push('No gate result has been recorded for this heat.');
    trace.push({ read: 'gate', status: 'missing', evidenceIds: [] });
    return finish('insufficient_evidence', 'unknown', 'low');
  }
  const gateRef = record(`gate/${gate.gateId}`, { decision: gate.decision, stale, validUntil: gate.validUntil });
  trace.push({ read: 'gate', status: 'ok', evidenceIds: [gateRef] });
  const validUntil = new Date(gate.validUntil).getTime();
  if (stale || !Number.isFinite(validUntil) || validUntil <= now || heat.status !== 'PLANNED') {
    gaps.push('The gate result is historical or no longer matches the current charge, lots, or gate rules.');
    return finish('insufficient_evidence', 'unknown', 'low');
  }
  if (!['HOLD', 'WARN', 'GO'].includes(gate.decision)) {
    gaps.push('The gate decision is unavailable.');
    return finish('insufficient_evidence', 'unknown', 'low');
  }
  if (gate.decision !== 'HOLD') {
    for (const item of gate.checks || []) if (item.status === 'WARN') domains.add(item.id);
    return finish(gate.decision === 'GO' ? 'false_alarm' : 'warning', gate.decision === 'GO' ? 'none' : 'moderate', 'high');
  }
  const failed = (gate.checks || []).filter(check => check.status === 'FAIL');
  const unresolvedChecks = new Set();
  for (const [index, check] of failed.entries()) {
    const checkId = Object.hasOwn(CHECKS, check.id) ? check.id : 'unclassified';
    if (checkId === 'unclassified') {
      // New producers can attach typed version evidence without registering a check name.
      const proof = check.diagnostics;
      const validVersion = value => Number.isSafeInteger(value) && value >= 0 && value <= 1000000;
      const versionMismatch = proof?.kind === 'schema_version' && validVersion(proof.expected) &&
        validVersion(proof.observed) && proof.expected !== proof.observed;
      const data = versionMismatch ? { kind: 'schema_version_mismatch', expected: proof.expected, observed: proof.observed }
        : { kind: 'unsupported_gate_check', failedCheckOrdinal: index + 1 };
      const ref = record(`gate/${gate.gateId}/unclassified/${index + 1}`, data);
      trace.push({ read: 'unclassified', status: versionMismatch ? 'ok' : 'incomplete', evidenceIds: [ref] });
      if (versionMismatch) {
        const domain = 'Data contract';
        domains.add(domain);
        causes.push({ domain, statement: 'The recorded upstream schema version differs from the version expected by the failed gate check.', evidenceIds: [gateRef, ref] });
      } else {
        unresolvedChecks.add(checkId);
        gaps.push(`Failed check ${index + 1} needs its upstream event type, component identifier, and a timestamped diagnostic record.`);
      }
      continue;
    }
    const details = check.details?.length ? check.details.filter(item => item.status === 'FAIL') : [check];
    const references = [];
    for (const detail of details.slice(0, 50)) {
      const finding = projectFinding(check, detail);
      if (!finding) {
        unresolvedChecks.add(checkId);
        continue;
      }
      const id = record(`gate/${gate.gateId}/checks/${checkId}`, finding);
      references.push(id);
      const [domain, statement] = BLOCKERS[finding.kind];
      const evidenceIds = [gateRef, id];
      const cause = (causeDomain, summary, refs) => {
        domains.add(causeDomain);
        causes.push({ domain: causeDomain, statement: summary, evidenceIds: refs });
      };
      for (const reader of readers) {
        try {
          reader({ finding, gate, detail, baseline: evidenceIds, cause,
            hypothesis: (statement, result, refs) => hypotheses.push({ statement, result, evidenceIds: refs }),
            conflict: (statement, refs) => conflicts.push({ statement, evidenceIds: refs }),
            gap: statement => { if (!gaps.includes(statement)) gaps.push(statement); },
            read: (source, data, at) => {
              const ref = record(source, data, at);
              trace.push({ read: source, status: 'ok', evidenceIds: [ref] });
              return ref;
            },
          });
        } catch {
          unresolvedChecks.add(checkId);
          trace.push({ read: `${checkId}/source`, status: 'unavailable', evidenceIds: [id] });
        }
      }
      if (finding.element) {
        const contributors = gate.prediction?.sources?.[finding.element] || [];
        const lots = contributors.slice(0, 5).filter(lot =>
          typeof lot.lotId === 'string' && /^[A-Z]{2,8}-\d{3,10}$/.test(lot.lotId) &&
          Number.isFinite(lot.sharePct) && lot.sharePct >= 0 && lot.sharePct <= 100
        ).map(({ lotId, sharePct }) => ({ lotId, sharePct }));
        if (lots.length) {
          const source = record(`gate/${gate.gateId}/prediction/sources/${finding.element}`,
            { element: finding.element, contributors: lots });
          evidenceIds.push(source);
          references.push(source);
        }
      }
      cause(domain, statement, evidenceIds);
    }
    if (!details.length || details.length > 50) unresolvedChecks.add(checkId);
    trace.push({ read: checkId, status: references.length ? 'ok' : 'incomplete', evidenceIds: references });
  }
  if (causes.some(cause => cause.domain === 'Chemistry prediction')) {
    gaps.push('Chemistry findings are predictions from charge inputs. Confirm measured composition independently.');
  }
  if (causes.some(cause => cause.domain === 'Service dependency')) {
    gaps.push('Dependency availability explains the failed check. Its internal failure reason requires service telemetry.');
  }
  for (const id of unresolvedChecks) gaps.push(`Additional structured evidence is needed for ${id}.`);
  if (conflicts.length) gaps.push('Resolve conflicting source evidence before proposing a charge change.');
  if (!causes.length) gaps.push('The gate recorded a HOLD, but available evidence does not establish its causes.');
  return finish('incident', 'high', !causes.length ? 'low' : conflicts.length || unresolvedChecks.size ? 'moderate' : 'high');
}

module.exports = { investigateHeat };
