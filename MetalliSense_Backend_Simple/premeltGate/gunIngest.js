/**
 * Ingest adapter for handheld XRF/LIBS exports.
 *
 * Accepts the CSV a gun exports (from the simulator via OPC UA, or a real
 * device's file), flags each piece with plant limits, and turns the session
 * into a lot decision.
 *
 * Gun readings are NEVER averaged into lot chemistry: a few surface spots
 * cannot represent a 20-tonne load. They produce evidence and flags —
 * pieces tested, pieces failed, worst reading — which decide whether the
 * lot is RELEASED, RESTRICTED or QUARANTINED.
 */
const { parse } = require('csv-parse/sync');
const store = require('./store');
const { settings } = require('./config');

const ELEMENTS = ['Cu', 'Ni', 'Cr', 'Mo', 'Sn', 'Mn', 'Si', 'C', 'P', 'S'];
const SCRAP_TYPES = ['STEEL_SCRAP', 'CI_SCRAP'];

function num(v) {
  if (v === '' || v === undefined || v === null) return null;
  if (v === 'NA' || String(v).startsWith('<')) return v; // keep device markers
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function parseCsv(csvText) {
  const records = parse(csvText, { columns: headers => {
    if (!headers.includes('lot_id')) throw Object.assign(new Error('Inspection CSV is missing the required lot_id column'),
      { status: 400, importCode: 'SCHEMA_MISSING_LOT_ID' });
    return headers;
  }, bom: true, trim: true, skip_empty_lines: true });
  return records.map((r) => {
    const values = {};
    ELEMENTS.forEach((el) => { values[el] = num(r[el]); });
    return {
      timestamp: r.timestamp,
      deviceId: r.device_id,
      deviceType: r.device_type,
      mode: r.mode,
      lotId: r.lot_id,
      pieceNo: Number(r.piece_no),
      surfaceOk: String(r.surface_ok) === '1',
      testSeconds: Number(r.test_seconds) || null,
      values,
      deviceFlags: r.flags ? String(r.flags).split('|').filter(Boolean) : [],
    };
  });
}

const val = (v) => (typeof v === 'number' ? v : 0);

function flagPiece(reading) {
  const g = settings.gun;
  const v = reading.values;
  const flags = [];
  if (!reading.surfaceOk) return ['SURFACE_UNRELIABLE'];
  const stainless = val(v.Cr) >= g.stainlessCrMin || (val(v.Cr) > 5 && val(v.Ni) > 3);
  if (stainless) flags.push('STAINLESS');
  if (val(v.Cu) > g.pieceCuLimit) flags.push('CU_HIGH');
  if (!stainless && (val(v.Cr) > g.alloyCrMin || val(v.Mo) > g.alloyMoMin || val(v.Ni) > g.alloyNiMin)) flags.push('ALLOY_STEEL');
  return flags;
}

/** Turn a set of flagged readings into evidence + a lot decision. */
function evaluate(readings) {
  const g = settings.gun;
  const n = readings.length;
  const reliable = readings.filter((r) => r.surfaceOk);
  const count = (f) => readings.filter((r) => r.flags.includes(f)).length;
  const cu = count('CU_HIGH');
  const stainless = count('STAINLESS');
  const alloy = count('ALLOY_STEEL');

  const worst = {};
  ELEMENTS.forEach((el) => {
    const nums = reliable.map((r) => r.values[el]).filter((x) => typeof x === 'number');
    if (nums.length) {
      const max = Math.max(...nums);
      worst[el] = { value: max, pieceNo: reliable.find((r) => r.values[el] === max)?.pieceNo };
    }
  });

  const evidence = { piecesTested: n, reliable: reliable.length, cuHigh: cu, stainless, alloySteel: alloy, worst };
  const nr = Math.max(reliable.length, 1);

  let decision;
  if (n === 0) {
    decision = { status: 'AWAITING_QA', reason: 'No readings in session' };
  } else if (reliable.length / n < g.minReliableShare) {
    decision = { status: 'AWAITING_QA', reason: `Inconclusive: only ${reliable.length}/${n} readings reliable (paint/oil/rust). Clean or grind and re-test.`, retest: true };
  } else if (stainless > 0) {
    decision = { status: 'QUARANTINED', reason: `${stainless} stainless piece(s) found — segregate the load before use` };
  } else if (alloy / nr >= g.alloyQuarantineShare) {
    decision = { status: 'QUARANTINED', reason: `Wrong grade: ${alloy}/${nr} pieces are alloy steel (Cr/Mo/Ni)` };
  } else if (cu / nr >= g.cuQuarantineShare) {
    decision = { status: 'QUARANTINED', reason: `Copper contamination: ${cu}/${nr} pieces above ${g.pieceCuLimit}% Cu` };
  } else if (cu > 0) {
    decision = { status: 'RESTRICTED', reason: `${cu}/${nr} copper-bearing piece(s) — pick out visible copper, limit share`, restriction: { maxSharePct: g.cuRestrictedMaxShare } };
  } else if (alloy > 0) {
    decision = { status: 'RESTRICTED', reason: `${alloy}/${nr} alloy-steel piece(s) — limit share`, restriction: { maxSharePct: g.alloyRestrictedMaxShare } };
  } else {
    decision = { status: 'RELEASED', reason: `${reliable.length} pieces tested, none flagged` };
  }
  return { evidence, decision };
}

/**
 * Store a session from CSV text and apply the decision to the lot.
 * meta: { inspector, via: 'OPC_UA_SIMULATOR'|'CSV_UPLOAD', sessionId?, loadLabel? }
 */
// Loaded lazily: the scorecard needs the store, which is still loading when this file is first required.
function supplierGradeD(lot) {
  const g = require('./supplierScorecard').gradeForLot(lot);
  return g && g.grade === 'D' ? g : null;
}

function inspectCsv(csvText, meta = {}) {
  let parsed;
  try {
    parsed = parseCsv(csvText);
  } catch (error) {
    if (!/^CSV_/.test(error.code || '')) throw error;
    throw Object.assign(new Error('Malformed handheld inspection CSV'), { status: 400, importCode: 'MALFORMED_CSV' });
  }
  const readings = parsed.map((r) => ({ ...r, flags: flagPiece(r) }));
  if (!readings.length) throw Object.assign(new Error('CSV contains no readings'), { status: 400 });

  const lotIds = [...new Set(readings.map((r) => r.lotId))];
  if (meta.expectedLotId && (lotIds.length !== 1 || lotIds[0] !== meta.expectedLotId)) {
    throw Object.assign(new Error('CSV readings do not match the selected lot'), { status: 400, importCode: 'LOT_MISMATCH' });
  }
  if (lotIds.length !== 1) throw Object.assign(new Error('One session must cover exactly one lot'), { status: 400 });
  const lot = store.getLot(lotIds[0]);
  if (!lot) throw Object.assign(new Error(`Lot ${lotIds[0]} not found`), { status: 404 });
  if (!SCRAP_TYPES.includes(lot.materialType)) throw Object.assign(new Error(`${lot.lotId} is ${lot.materialType}; yard gun inspection is for scrap lots`), { status: 400 });

  const { evidence, decision } = evaluate(readings);
  return { lot, readings, evidence, decision };
}

function previewCsv(csvText, expectedLotId) {
  const { lot, evidence, decision } = inspectCsv(csvText, { expectedLotId });
  return { lotId: lot.lotId, schema: 'PASS', screening: decision.status,
    readings: evidence.piecesTested, reliableReadings: evidence.reliable,
    changesApplied: false, releaseDecision: 'NOT_APPLIED' };
}

function ingestCsv(csvText, meta = {}) {
  const { lot, readings, evidence, decision } = inspectCsv(csvText, meta);
  const session = store.sessions.add({
    sessionId: meta.sessionId || store.sessions.nextId(),
    lotId: lot.lotId,
    device: readings[0].deviceType,
    deviceId: readings[0].deviceId,
    inspector: meta.inspector || 'Yard inspector',
    via: meta.via || 'CSV_UPLOAD',
    ingestedAt: new Date(),
    startedAt: new Date(readings[0].timestamp || Date.now()),
    endedAt: new Date(readings[readings.length - 1].timestamp || Date.now()),
    readings,
    evidence,
    decision,
    csv: csvText,
  });
  lot.sessionIds.push(session.sessionId);

  // Guard against "re-test until it passes": a lot quarantined by the gun
  // stays quarantined until QA releases it by hand with a reason.
  const locked = ['REJECTED', 'CONSUMED'].includes(lot.status) || (lot.status === 'QUARANTINED' && lot.decidedBy === 'GUN');
  if (locked) {
    session.decision.applied = false;
    session.decision.note = `Lot stays ${lot.status}; a manual QA decision is needed to change it.`;
    store.touch(lot);
  } else if (['RELEASED', 'RESTRICTED'].includes(decision.status) && supplierGradeD(lot)) {
    // Grade-D supplier: a passing gun result is not enough — a manager must approve the release.
    const g = supplierGradeD(lot);
    store.setStatus(lot, 'AWAITING_QA', `Gun result ${decision.status}${decision.restriction ? ` (max ${decision.restriction.maxSharePct}%)` : ''}, but ${lot.supplier} is grade D (score ${g.score}) — manager approval needed to release`, session.inspector, { decidedBy: 'GUN' });
    lot.flags = ['MANAGER_APPROVAL_REQUIRED'];
    session.decision.applied = false;
    session.decision.managerApprovalRequired = true;
    session.decision.note = 'Supplier grade D: waiting for manager approval on Raw Material Stock.';
  } else {
    store.setStatus(lot, decision.status, decision.reason, session.inspector, {
      restriction: decision.restriction || null,
      decidedBy: 'GUN',
    });
    lot.flags = decision.retest ? ['RETEST_AFTER_CLEANING'] : [];
    session.decision.applied = true;
  }
  store.log('GUN_SESSION', lot.lotId, session.inspector,
    `${session.sessionId} ${session.device}: ${evidence.piecesTested} pieces, Cu-high ${evidence.cuHigh}, stainless ${evidence.stainless}, alloy ${evidence.alloySteel} → ${decision.status}`);
  return session;
}

module.exports = { ingestCsv, previewCsv, parseCsv, evaluate, flagPiece };
