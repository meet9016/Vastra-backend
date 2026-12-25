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

function buildColorMeterMap(colors) {
  const map = new Map();
  if (!Array.isArray(colors)) return map;
  for (const c of colors) {
    const name = String(c?.color_name || '').trim();
    const mtr = Math.max(0, toNum(c?.meters));
    if (!name || mtr <= 0) continue;
    const key = name.toLowerCase();
    const existing = map.get(key);
    if (existing) {
      existing.meters = round2(existing.meters + mtr);
    } else {
      map.set(key, { name, hex: String(c?.color_hex || '#64748b').trim(), meters: round2(mtr) });
    }
  }
  return map;
}

function computeAverages({
  totalMtr,
  avgTop,
  avgBottom,
  avgDupatta,
  customPcs,
  customTopPcs = null,
  customBottomPcs = null,
  customDupattaPcs = null,
  colors = [],
  topColor = '',
  bottomColor = '',
  dupattaColor = '',
}) {
  const mtr = Math.max(0, toNum(totalMtr));
  const top = Math.max(0, toNum(avgTop));
  const bottom = Math.max(0, toNum(avgBottom));
  const dupatta = Math.max(0, toNum(avgDupatta));
  const combined = round2(top + bottom + dupatta);

  const validParts = new Set(['top', 'bottom', 'dupatta']);
  const validRows = Array.isArray(colors)
    ? colors
        .map((c, idx) => {
          const name = String(c?.color_name || '').trim();
          const meters = Math.max(0, toNum(c?.meters));
          const parts = Array.isArray(c?.parts)
            ? [...new Set(c.parts.map((p) => String(p || '').trim().toLowerCase()).filter((p) => validParts.has(p)))]
            : [];
          return { idx, name, key: name.toLowerCase(), meters: round2(meters), parts };
        })
        .filter((r) => r.name && r.meters > 0)
    : [];

  const hasRowParts = validRows.some((r) => r.parts.length > 0);

  let estFullPcs = 0;
  let estTopPcs = 0;
  let estBottomPcs = 0;
  let estDupattaPcs = 0;
  let topMtr = mtr;
  let bottomMtr = mtr;
  let dupattaMtr = mtr;
  let assignedMtr = 0;
  let unassignedMtr = mtr;
  let hasColorMapping = false;

  if (hasRowParts) {
    hasColorMapping = true;
    // Map each part ('top' | 'bottom' | 'dupatta') to the color row index that owns it
    const partToRow = { top: null, bottom: null, dupatta: null };
    for (const r of validRows) {
      for (const p of r.parts) {
        partToRow[p] = r;
      }
    }

    const assignedRowIds = new Set(
      Object.values(partToRow)
        .filter(Boolean)
        .map((r) => r.idx)
    );
    for (const r of validRows) {
      if (assignedRowIds.has(r.idx)) assignedMtr += r.meters;
    }
    assignedMtr = round2(assignedMtr);
    unassignedMtr = round2(Math.max(0, mtr - assignedMtr));

    const partDefs = [
      { key: 'top', avg: top, row: partToRow.top },
      { key: 'bottom', avg: bottom, row: partToRow.bottom },
      { key: 'dupatta', avg: dupatta, row: partToRow.dupatta },
    ];

    const groups = new Map();
    for (const p of partDefs) {
      const poolMtr = p.row ? p.row.meters : unassignedMtr;
      if (p.key === 'top') topMtr = poolMtr;
      else if (p.key === 'bottom') bottomMtr = poolMtr;
      else dupattaMtr = poolMtr;

      if (p.avg > 0) {
        const gKey = p.row ? `row:${p.row.idx}` : '__ALL__';
        const g = groups.get(gKey) || { mtr: poolMtr, sumAvg: 0, members: [] };
        g.sumAvg = round2(g.sumAvg + p.avg);
        g.members.push(p.key);
        groups.set(gKey, g);
      }
    }

    if (groups.size > 0) {
      let minSets = Infinity;
      for (const g of groups.values()) {
        const sets = g.sumAvg > 0 ? Math.floor(g.mtr / g.sumAvg) : 0;
        for (const memberKey of g.members) {
          if (memberKey === 'top') estTopPcs = sets;
          else if (memberKey === 'bottom') estBottomPcs = sets;
          else estDupattaPcs = sets;
        }
        if (sets < minSets) minSets = sets;
      }
      estFullPcs = Number.isFinite(minSets) ? minSets : 0;
    }
  } else {
    // Legacy fallback: match by color name (top_color / bottom_color / dupatta_color)
    const colorMap = buildColorMeterMap(colors);
    const parts = [
      { key: 'top', avg: top, rawColor: String(topColor || '').trim() },
      { key: 'bottom', avg: bottom, rawColor: String(bottomColor || '').trim() },
      { key: 'dupatta', avg: dupatta, rawColor: String(dupattaColor || '').trim() },
    ].map((p) => {
      const cKey = p.rawColor.toLowerCase();
      const matched = cKey && colorMap.has(cKey) ? colorMap.get(cKey) : null;
      return { ...p, colorKey: matched ? cKey : '', colorObj: matched };
    });

    const assignedColorKeys = new Set(parts.filter((p) => p.colorKey).map((p) => p.colorKey));
    hasColorMapping = assignedColorKeys.size > 0;

    if (!hasColorMapping) {
      estFullPcs = combined > 0 ? Math.floor(mtr / combined) : 0;
      estTopPcs = top > 0 ? Math.floor(mtr / top) : 0;
      estBottomPcs = bottom > 0 ? Math.floor(mtr / bottom) : 0;
      estDupattaPcs = dupatta > 0 ? Math.floor(mtr / dupatta) : 0;
    } else {
      for (const cKey of assignedColorKeys) {
        assignedMtr += colorMap.get(cKey).meters;
      }
      assignedMtr = round2(assignedMtr);
      unassignedMtr = round2(Math.max(0, mtr - assignedMtr));

      const groups = new Map();
      for (const p of parts) {
        const poolMtr = p.colorKey ? p.colorObj.meters : unassignedMtr;
        if (p.key === 'top') topMtr = poolMtr;
        else if (p.key === 'bottom') bottomMtr = poolMtr;
        else dupattaMtr = poolMtr;

        if (p.avg > 0) {
          const gKey = p.colorKey || '__ALL__';
          const g = groups.get(gKey) || { mtr: poolMtr, sumAvg: 0, members: [] };
          g.sumAvg = round2(g.sumAvg + p.avg);
          g.members.push(p.key);
          groups.set(gKey, g);
        }
      }

      if (groups.size > 0) {
        let minSets = Infinity;
        for (const g of groups.values()) {
          const sets = g.sumAvg > 0 ? Math.floor(g.mtr / g.sumAvg) : 0;
          for (const memberKey of g.members) {
            if (memberKey === 'top') estTopPcs = sets;
            else if (memberKey === 'bottom') estBottomPcs = sets;
            else estDupattaPcs = sets;
          }
          if (sets < minSets) minSets = sets;
        }
        estFullPcs = Number.isFinite(minSets) ? minSets : 0;
      }
    }
  }

  const autoFullPcs = estFullPcs;
  const autoTopPcs = estTopPcs;
  const autoBottomPcs = estBottomPcs;
  const autoDupattaPcs = estDupattaPcs;

  const parseOpt = (v) =>
    v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v)) && Number(v) >= 0
      ? Math.round(Number(v))
      : null;
  const cTop = parseOpt(customTopPcs);
  const cBottom = parseOpt(customBottomPcs);
  const cDupatta = parseOpt(customDupattaPcs);
  const hasCustomPartPcs = cTop !== null || cBottom !== null || cDupatta !== null;

  if (cTop !== null) estTopPcs = cTop;
  if (cBottom !== null) estBottomPcs = cBottom;
  if (cDupatta !== null) estDupattaPcs = cDupatta;

  if (hasCustomPartPcs) {
    const activePcs = [];
    if (top > 0 || cTop !== null) activePcs.push(estTopPcs);
    if (bottom > 0 || cBottom !== null) activePcs.push(estBottomPcs);
    if (dupatta > 0 || cDupatta !== null) activePcs.push(estDupattaPcs);
    if (activePcs.length > 0) estFullPcs = Math.min(...activePcs);
  }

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
    autoFullPcs,
    autoTopPcs,
    autoBottomPcs,
    autoDupattaPcs,
    hasCustomPartPcs,
    topMtr,
    bottomMtr,
    dupattaMtr,
    assignedMtr,
    unassignedMtr,
    hasColorMapping,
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
