const store = require('./store');

const time = value => value == null ? NaN : new Date(value).getTime();
const safeId = value => /^[A-Z]{2,8}-\d{3,10}$/.test(value || '');
const RELEASE = new Set(['RELEASED', 'RESTRICTED', 'AWAITING_QA', 'PROVISIONAL', 'QUARANTINED', 'REJECTED', 'CONSUMED']);
const UPLOAD_REASONS = new Set(['MALFORMED_CSV', 'LOT_MISMATCH', 'SCHEMA_MISSING_LOT_ID']);
const OUTCOMES = new Set(['HTTP_ERROR', 'RATE_LIMITED', 'TIMEOUT', 'CONNECTION_ERROR', 'RESPONSE_CONTRACT', 'USABLE_RESPONSE']);
const MOVEMENT_TYPES = new Set(['ADJUST', 'CHARGE', 'RECEIPT', 'RETURN']);

// Readers expose typed facts. No raw response body, inspector name or CSV enters the report.
function material({ finding, read, hypothesis, baseline, conflict }) {
  if (!finding.lotId || !['lot_status', 'lot_missing', 'restricted_share', 'stock_shortage'].includes(finding.kind)) return;
  const lot = store.getLot(finding.lotId);
  const availableKg = lot && store.availableKg(finding.lotId);
  const id = read('materials/ledger', { kind: 'material_ledger', lotId: finding.lotId,
    exists: !!lot, availableKg, ...(RELEASE.has(lot?.status) ? { releaseStatus: lot.status } : {}) }, new Date());
  const matched = finding.kind === 'lot_missing' ? !lot : finding.kind === 'stock_shortage' ? availableKg === finding.actual
    : finding.kind === 'lot_status' ? lot?.status === finding.lotStatus : lot?.status === 'RESTRICTED';
  hypothesis('The material ledger corroborates the recorded blocker.', matched ? 'supported' : 'uncertain', [...baseline, id]);
  if (!matched) conflict('The live material ledger differs from the gate evidence. Reconcile the two records before recommending a charge.', [...baseline, id]);
}

function stockHistory({ finding, gate, read, hypothesis, baseline, cause, gap, conflict }) {
  if (finding.kind !== 'stock_shortage' || !finding.lotId) return;
  const movements = store.listMovements(finding.lotId);
  const cutoff = time(gate.at);
  if (movements.length > 1000 || movements.some(movement => !Number.isFinite(time(movement.at)) || !Number.isFinite(movement.kg))) {
    gap('Movement history is incomplete or exceeds the replay limit. The stock shortfall is visible, but its origin needs a ledger review.');
    return;
  }
  const history = movements.reverse().filter(movement => time(movement.at) <= cutoff)
    .sort((a, b) => time(a.at) - time(b.at));
  const rounded = kg => Math.round(kg * 10) / 10;
  let balance = 0;
  let crossing;
  for (const movement of history) {
    const beforeKg = rounded(balance);
    balance += movement.kg;
    if (beforeKg >= finding.limit && rounded(balance) < finding.limit) crossing = { movement, beforeKg, afterKg: rounded(balance) };
  }
  const replay = read('materials/movement-replay', { kind: 'stock_movement_replay', lotId: finding.lotId,
    entries: history.length, balanceAtGateKg: rounded(balance), requiredKg: finding.limit }, new Date());
  if (rounded(balance) !== finding.actual) {
    conflict('The timestamped movement history does not reproduce the gate balance. The cause of the shortage is unresolved.', [...baseline, replay]);
    hypothesis('The movement history reconstructs the recorded stock shortfall.', 'uncertain', [...baseline, replay]);
    return;
  }
  if (!crossing) {
    hypothesis('A recorded movement reduced a previously adequate balance below the requested mass.', 'ruled_out', [...baseline, replay]);
    return;
  }
  const { movement, beforeKg, afterKg } = crossing;
  const event = read('materials/movement', { kind: 'stock_threshold_crossing', lotId: finding.lotId,
    ...(safeId(movement.id) && { movementId: movement.id }), type: MOVEMENT_TYPES.has(movement.type) ? movement.type : 'OTHER',
    beforeKg, afterKg, changeKg: movement.kg, requiredKg: finding.limit }, movement.at);
  const refs = [event, replay, ...baseline];
  hypothesis('A recorded movement reduced a previously adequate balance below the requested mass.', 'supported', refs);
  cause('Stock movement', 'A ledger movement reduced previously sufficient stock below the charge requirement, and the reconstructed balance matches the gate.', refs);
}

function inspection({ finding, detail, read, hypothesis, baseline, cause, conflict, gap }) {
  if (finding.kind !== 'inspection_missing' || !finding.lotId) return;
  const lotId = finding.lotId;
  const sessions = store.sessions.list(lotId);
  const cutoff = time(detail.checkedAt);
  if (!Number.isFinite(cutoff)) {
    gap('The inspection check did not record its read time. The session timeline cannot independently confirm the recorded blocker.');
    return;
  }
  const accepted = sessions.filter(session => time(session.ingestedAt) <= cutoff);
  const ambiguous = sessions.some(session => !Number.isFinite(time(session.ingestedAt)));
  const index = read('gun/session-index', { kind: 'inspection_session_index', lotId,
    recordedByGate: accepted.length, legacyTimestampUnknown: ambiguous }, new Date());
  hypothesis('An accepted inspection was already available to the gate.', accepted.length ? 'supported' : ambiguous ? 'uncertain' : 'ruled_out', [...baseline, index]);
  if (accepted.length) conflict('The session index records an accepted session before the gate read, but the gate reported a missing inspection.', [...baseline, index]);

  const failure = detail.importFailure;
  const event = failure && store.audit().find(entry => entry.type === 'GUN_IMPORT_REJECTED' && entry.ref === lotId &&
    time(entry.at) === time(failure.at) && entry.detail === failure.code);
  if (!event || !UPLOAD_REASONS.has(event.detail) || !(time(event.at) <= cutoff)) {
    hypothesis('An inspection upload was rejected before the gate check.', 'uncertain', [...baseline, index]);
    return;
  }
  const schemaMismatch = event.detail === 'SCHEMA_MISSING_LOT_ID';
  const rejected = read('gun/import-audit', { kind: 'inspection_import_rejected', lotId, code: event.detail,
    ...(schemaMismatch && { missingRequiredColumn: 'lot_id' }) }, event.at);
  hypothesis('An inspection upload was rejected before the gate check.', 'supported', [rejected, ...baseline]);
  if (!accepted.length && !ambiguous) cause(schemaMismatch ? 'Inspection data contract' : 'Inspection ingestion',
    schemaMismatch ? 'The inspection export lacked the required lot_id column. The adapter rejected it and the gate had no accepted inspection.'
      : 'The upload was rejected and the session index had no accepted inspection at the time of the HOLD.', [rejected, index, ...baseline]);
}

function dependency({ finding, detail, read, hypothesis, baseline, cause }) {
  if (finding.kind !== 'dependency_unavailable') return;
  const receipt = detail.telemetry;
  if (!receipt || !OUTCOMES.has(receipt.outcome) || !Number.isFinite(time(receipt.startedAt)) ||
      !(time(receipt.endedAt) >= time(receipt.startedAt))) return;
  const status = Number.isInteger(receipt.status) && receipt.status >= 100 && receipt.status <= 599 ? receipt.status : undefined;
  const outcome = status === 429 ? 'RATE_LIMITED' : receipt.outcome;
  const retry = receipt.retryAfterSeconds;
  const ref = read('assessment/request-receipt', { kind: 'assessment_request_receipt', outcome,
    ...(status && { httpStatus: status }), ...(status === 429 && Number.isInteger(retry) && retry >= 0 && retry <= 86400 && { retryAfterSeconds: retry }),
    durationMs: time(receipt.endedAt) - time(receipt.startedAt) }, receipt.endedAt);
  const refs = [ref, ...baseline];
  hypothesis('The assessment returned a valid risk result that reached the hold threshold.', 'ruled_out', refs);
  const signals = {
    RATE_LIMITED: 'The assessment service reported rate limiting (HTTP 429), so the gate had no usable risk result.',
    HTTP_ERROR: 'The assessment request received an HTTP error and produced no usable risk result.',
    TIMEOUT: 'The assessment request timed out without a usable risk result.',
    CONNECTION_ERROR: 'The assessment request failed before receiving an HTTP response.',
    RESPONSE_CONTRACT: 'The assessment service replied with data outside the expected response contract.',
  };
  if (signals[outcome]) cause(outcome === 'RATE_LIMITED' ? 'Assessment rate limit' : 'Assessment transport or contract', signals[outcome], refs);
}

function lab({ finding, gate, read, hypothesis, baseline }) {
  if (finding.kind !== 'qa_missing' || !safeId(finding.lotId)) return;
  const results = store.qa.list(finding.lotId).filter(result => time(result.enteredAt) <= time(gate.at));
  const id = read('lab/result-index', { kind: 'lab_result_index', lotId: finding.lotId,
    resultsEntered: results.length, currentlyApproved: results.filter(result => result.status === 'APPROVED').length }, new Date());
  hypothesis('A lab result was entered before the gate, but it may still have needed approval.',
    results.length ? 'supported' : 'ruled_out', [...baseline, id]);
}

module.exports = { sourceReaders: Object.freeze([material, stockHistory, inspection, dependency, lab]), time };
