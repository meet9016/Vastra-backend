function toNum(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function round2(n) {
  return Math.round((toNum(n) + Number.EPSILON) * 100) / 100;
}

function csvCell(val) {
  const str = val === null || val === undefined ? '' : String(val);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function computeAverages({ totalMtr, avgTop, avgBottom, avgDupatta, customPcs }) {
  const mtr = Math.max(0, toNum(totalMtr));
  const top = Math.max(0, toNum(avgTop));
  const bottom = Math.max(0, toNum(avgBottom));
  const dupatta = Math.max(0, toNum(avgDupatta));
  const combined = round2(top + bottom + dupatta);
  const estFullPcs = combined > 0 ? Math.floor(mtr / combined) : 0;
  const estTopPcs = top > 0 ? Math.floor(mtr / top) : 0;
  const estBottomPcs = bottom > 0 ? Math.floor(mtr / bottom) : 0;
  const estDupattaPcs = dupatta > 0 ? Math.floor(mtr / dupatta) : 0;
  const effectivePcs =
    customPcs !== null && customPcs !== undefined && customPcs !== '' && toNum(customPcs) > 0
      ? Math.round(toNum(customPcs))
      : estFullPcs;
  return {
    combined,
    estFullPcs,
    estTopPcs,
    estBottomPcs,
    estDupattaPcs,
    effectivePcs,
  };
}

function computeInnerAmount({ hasInner, innerAvg, innerRate, innerRateUnit, totalMtr, effectivePcs }) {
  if (!hasInner) return 0;
  const rate = Math.max(0, toNum(innerRate));
  const avg = Math.max(0, toNum(innerAvg));
  if (innerRateUnit === 'PER_PCS') {
    return round2(Math.max(0, effectivePcs) * rate);
  }
  const innerMtr = avg > 0 ? Math.max(0, effectivePcs) * avg : Math.max(0, toNum(totalMtr));
  return round2(innerMtr * rate);
}

function mapColorsForEntries(db, entryIds) {
  if (!entryIds.length) return {};
  const placeholders = entryIds.map(() => '?').join(',');
  const rows = db
    .prepare(`SELECT * FROM fabric_entry_colors WHERE entry_id IN (${placeholders}) ORDER BY id ASC`)
    .all(...entryIds);
  const map = {};
  for (const r of rows) {
    if (!map[r.entry_id]) map[r.entry_id] = [];
    map[r.entry_id].push(r);
  }
  return map;
}

const SIZE_KEYS = ['S', 'M', 'L', 'XL', 'XXL'];

function defaultSizeAvgs(baseAvg = 0) {
  const b = Math.max(0, toNum(baseAvg));
  if (b <= 0) return { S: 0, M: 0, L: 0, XL: 0, XXL: 0 };
  return {
    S: round2(Math.max(0.1, b - 0.2)),
    M: round2(Math.max(0.1, b - 0.1)),
    L: round2(b),
    XL: round2(b + 0.15),
    XXL: round2(b + 0.3),
  };
}

function normalizeSizeBreakdown(raw, { totalMtr = 0, totalPcs = 0, combinedAvg = 0 } = {}) {
  let obj = raw;
  if (typeof raw === 'string') {
    if (!raw.trim()) return null;
    try {
      obj = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!obj || typeof obj !== 'object') return null;

  const mode = obj.mode === 'avg' ? 'avg' : 'ratio';
  const ratios = {};
  const avgs = {};
  const customPcs = {};
  const fallbackAvgs = defaultSizeAvgs(combinedAvg);

  for (const k of SIZE_KEYS) {
    ratios[k] = Math.max(0, Math.round(toNum(obj.ratios?.[k], 1)));
    avgs[k] = round2(Math.max(0, toNum(obj.avgs?.[k], fallbackAvgs[k])));
    customPcs[k] = Math.max(0, Math.round(toNum(obj.pcs?.[k], 0)));
  }

  if (mode === 'ratio') {
    const ratioSum = SIZE_KEYS.reduce((s, k) => s + ratios[k], 0);
    const pcs = {};
    let allocated = 0;
    if (ratioSum > 0 && totalPcs > 0) {
      const sets = Math.floor(totalPcs / ratioSum);
      for (const k of SIZE_KEYS) {
        pcs[k] = sets * ratios[k];
        allocated += pcs[k];
      }
    } else {
      for (const k of SIZE_KEYS) pcs[k] = 0;
    }
    return {
      mode: 'ratio',
      ratios,
      avgs,
      pcs,
      ratio_sum: ratioSum,
      sets: ratioSum > 0 ? Math.floor(Math.max(0, totalPcs) / ratioSum) : 0,
      allocated_pcs: allocated,
      remainder_pcs: Math.max(0, Math.round(totalPcs) - allocated),
      total_pcs: Math.round(totalPcs),
    };
  }

  // mode === 'avg': shows max PCS possible per size + tracks user-entered allocated PCS & meters used
  const max_pcs = {};
  let usedMtr = 0;
  let allocated = 0;
  for (const k of SIZE_KEYS) {
    max_pcs[k] = avgs[k] > 0 && totalMtr > 0 ? Math.floor(totalMtr / avgs[k]) : 0;
    usedMtr += customPcs[k] * avgs[k];
    allocated += customPcs[k];
  }
  usedMtr = round2(usedMtr);
  return {
    mode: 'avg',
    ratios,
    avgs,
    pcs: customPcs,
    max_pcs,
    allocated_pcs: allocated,
    used_mtr: usedMtr,
    remaining_mtr: round2(totalMtr - usedMtr),
    total_pcs: allocated > 0 ? allocated : Math.round(totalPcs),
  };
}

function parseSizeBreakdown(raw) {
  if (!raw || typeof raw !== 'string') return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

module.exports = {
  SIZE_KEYS,
  toNum,
  round2,
  csvCell,
  computeAverages,
  computeInnerAmount,
  defaultSizeAvgs,
  normalizeSizeBreakdown,
  parseSizeBreakdown,
  mapColorsForEntries,
};
