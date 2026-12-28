const store = require('./store');

const time = value => value == null ? NaN : new Date(value).getTime();
const safeId = value => /^[A-Z]{2,8}-\d{3,10}$/.test(value || '');
const RELEASE = new Set(['RELEASED', 'RESTRICTED', 'AWAITING_QA', 'PROVISIONAL', 'QUARANTINED', 'REJECTED', 'CONSUMED']);
const UPLOAD_REASONS = new Set(['MALFORMED_CSV', 'LOT_MISMATCH']);
const OUTCOMES = new Set(['HTTP_ERROR', 'TIMEOUT', 'CONNECTION_ERROR', 'RESPONSE_CONTRACT', 'USABLE_RESPONSE']);

// Readers expose typed facts. No raw response body, inspector name or CSV enters the report.
function material({ finding, read, hypothesis, baseline }) {
  if (!finding.lotId || !['lot_status', 'lot_missing', 'restricted_share', 'stock_shortage'].includes(finding.kind)) return;
  const lot = store.getLot(finding.lotId);
  const availableKg = lot && store.availableKg(finding.lotId);
  const id = read('materials/ledger', { kind: 'material_ledger', lotId: finding.lotId,
    exists: !!lot, availableKg, ...(RELEASE.has(lot?.status) ? { releaseStatus: lot.status } : {}) }, new Date());
  const matched = finding.kind === 'lot_missing' ? !lot : finding.kind === 'stock_shortage' ? availableKg === finding.actual
    : finding.kind === 'lot_status' ? lot?.status === finding.lotStatus : lot?.status === 'RESTRICTED';
  hypothesis('The material ledger corroborates the recorded blocker.', matched ? 'supported' : 'uncertain', [...baseline, id]);
}

function inspection({ finding, gate, detail, read, hypothesis, baseline, cause }) {
  if (finding.kind !== 'inspection_missing' || !finding.lotId) return;
  const lotId = finding.lotId;
  const sessions = store.sessions.list(lotId);
  const cutoff = time(gate.at);
  const accepted = sessions.filter(session => time(session.ingestedAt) <= cutoff);
  const ambiguous = sessions.some(session => !Number.isFinite(time(session.ingestedAt)));
  const index = read('gun/session-index', { kind: 'inspection_session_index', lotId,
    recordedByGate: accepted.length, legacyTimestampUnknown: ambiguous }, new Date());
  hypothesis('An accepted inspection was already available to the gate.', accepted.length ? 'supported' : ambiguous ? 'uncertain' : 'ruled_out', [...baseline, index]);

  const failure = detail.importFailure;
  const event = failure && store.audit().find(entry => entry.type === 'GUN_IMPORT_REJECTED' && entry.ref === lotId &&
    time(entry.at) === time(failure.at) && entry.detail === failure.code);
  if (!event || !UPLOAD_REASONS.has(event.detail) || !(time(event.at) <= cutoff)) {
    hypothesis('An inspection upload was rejected before the gate check.', 'uncertain', [...baseline, index]);
    return;
  }
  const rejected = read('gun/import-audit', { kind: 'inspection_import_rejected', lotId, code: event.detail }, event.at);
  hypothesis('An inspection upload was rejected before the gate check.', 'supported', [rejected, ...baseline]);
  if (!accepted.length && !ambiguous) cause('Inspection ingestion',
    'The upload was rejected and the session index had no accepted inspection at the time of the HOLD.', [rejected, index, ...baseline]);
}

function dependency({ finding, detail, read, hypothesis, baseline, cause }) {
  if (finding.kind !== 'dependency_unavailable') return;
  const receipt = detail.telemetry;
  if (!receipt || !OUTCOMES.has(receipt.outcome) || !Number.isFinite(time(receipt.startedAt)) ||
      !(time(receipt.endedAt) >= time(receipt.startedAt))) return;
  const status = Number.isInteger(receipt.status) && receipt.status >= 100 && receipt.status <= 599 ? receipt.status : undefined;
  const ref = read('assessment/request-receipt', { kind: 'assessment_request_receipt', outcome: receipt.outcome,
    ...(status && { httpStatus: status }), durationMs: time(receipt.endedAt) - time(receipt.startedAt) }, receipt.endedAt);
  const refs = [ref, ...baseline];
  hypothesis('The assessment returned a valid risk result that reached the hold threshold.', 'ruled_out', refs);
  const signals = {
    HTTP_ERROR: 'The assessment request received an HTTP error and produced no usable risk result.',
    TIMEOUT: 'The assessment request timed out without a usable risk result.',
    CONNECTION_ERROR: 'The assessment request failed before receiving an HTTP response.',
    RESPONSE_CONTRACT: 'The assessment service replied with data outside the expected response contract.',
  };
  if (signals[receipt.outcome]) cause('Assessment transport or contract', signals[receipt.outcome], refs);
}

function lab({ finding, gate, read, hypothesis, baseline }) {
  if (finding.kind !== 'qa_missing' || !safeId(finding.lotId)) return;
  const results = store.qa.list(finding.lotId).filter(result => time(result.enteredAt) <= time(gate.at));
  const id = read('lab/result-index', { kind: 'lab_result_index', lotId: finding.lotId,
    resultsEntered: results.length, currentlyApproved: results.filter(result => result.status === 'APPROVED').length }, new Date());
  hypothesis('A lab result was entered before the gate, but it may still have needed approval.',
    results.length ? 'supported' : 'ruled_out', [...baseline, id]);
}

module.exports = { sourceReaders: Object.freeze([material, inspection, dependency, lab]), time };
