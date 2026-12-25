const express = require('express');
const { mongoose, Party, Design, FabricEntry } = require('../models');
const {
  SIZE_KEYS,
  toNum,
  round2,
  csvCell,
  computeAverages,
  computeInnerAmount,
  normalizeSizeBreakdown,
} = require('../utils');

const router = express.Router();
const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

async function resolveParty(body) {
  if (body.party_id && mongoose.Types.ObjectId.isValid(body.party_id)) {
    const p = await Party.findById(body.party_id);
    if (p) return p._id;
  }
  if (body.party_name && String(body.party_name).trim()) {
    const name = String(body.party_name).trim();
    const existing = await Party.findOne({ name_key: name.toLowerCase() });
    if (existing) return existing._id;
    const created = await Party.create({ name, name_key: name.toLowerCase() });
    return created._id;
  }
  return null;
}

async function resolveDesign(body, metrics, normalizedSizes) {
  const avgTop = Math.max(0, toNum(body.avg_top));
  const avgBottom = Math.max(0, toNum(body.avg_bottom));
  const avgDupatta = Math.max(0, toNum(body.avg_dupatta));
  const hasInner = body.has_inner ? 1 : 0;
  const innerAvg = Math.max(0, toNum(body.inner_avg));
  const innerRate = Math.max(0, toNum(body.inner_rate));
  const innerRateUnit = body.inner_rate_unit === 'PER_PCS' ? 'PER_PCS' : 'PER_MTR';
  const fabricRate = Math.max(0, toNum(body.fabric_rate));
  const customPcs =
    body.custom_pcs !== null && body.custom_pcs !== undefined && body.custom_pcs !== ''
      ? Math.round(toNum(body.custom_pcs))
      : null;

  if (body.design_no && String(body.design_no).trim()) {
    const dNo = String(body.design_no).trim();
    const existing = await Design.findOne({ design_no_key: dNo.toLowerCase() });
    if (existing) {
      if (avgTop > 0) existing.avg_top = avgTop;
      if (avgBottom > 0) existing.avg_bottom = avgBottom;
      if (avgDupatta > 0) existing.avg_dupatta = avgDupatta;
      if (fabricRate > 0) existing.fabric_rate = fabricRate;
      if (hasInner) existing.has_inner = 1;
      if (innerAvg > 0) existing.inner_avg = innerAvg;
      if (innerRate > 0) existing.inner_rate = innerRate;
      existing.inner_rate_unit = innerRateUnit;
      if (normalizedSizes) {
        existing.size_breakdown = normalizedSizes;
        existing.markModified('size_breakdown');
      }
      await existing.save();
      return existing._id;
    }
    const created = await Design.create({
      design_no: dNo,
      design_no_key: dNo.toLowerCase(),
      avg_top: avgTop,
      avg_bottom: avgBottom,
      avg_dupatta: avgDupatta,
      has_inner: hasInner,
      inner_avg: innerAvg,
      inner_rate: innerRate,
      inner_rate_unit: innerRateUnit,
      fabric_rate: fabricRate,
      planned_pcs: customPcs || metrics.estFullPcs || null,
      size_breakdown: normalizedSizes || { mode: 'ratio', ratios: { S: 1, M: 2, L: 2, XL: 1, XXL: 1 } },
      status: 'ACTIVE',
    });
    return created._id;
  }

  if (body.design_id && mongoose.Types.ObjectId.isValid(body.design_id)) {
    const existing = await Design.findById(body.design_id);
    if (existing) return existing._id;
  }
  return null;
}

const VALID_COLOR_PARTS = new Set(['top', 'bottom', 'dupatta']);

function normalizeColors(colors) {
  if (!Array.isArray(colors)) return [];
  return colors
    .map((c) => {
      const parts = Array.isArray(c.parts)
        ? [...new Set(c.parts.map((p) => String(p || '').trim().toLowerCase()).filter((p) => VALID_COLOR_PARTS.has(p)))]
        : [];
      return {
        color_name: String(c.color_name || '').trim(),
        color_hex: String(c.color_hex || '#64748b').trim(),
        meters: round2(Math.max(0, toNum(c.meters))),
        parts,
      };
    })
    .filter((c) => c.color_name && c.meters > 0);
}

async function formatEntry(entry, partyMap, designMap) {
  const p = partyMap ? partyMap.get(entry.party_id.toString()) : await Party.findById(entry.party_id).lean();
  const d = designMap ? designMap.get(entry.design_id.toString()) : await Design.findById(entry.design_id).lean();
  const id = (entry._id || entry.id).toString();
  return {
    ...entry,
    id,
    _id: undefined,
    party_id: entry.party_id.toString(),
    design_id: entry.design_id.toString(),
    party_name: p?.name || '',
    party_name_gu: p?.name_gu || '',
    party_phone: p?.phone || '',
    party_city: p?.city || '',
    design_no: d?.design_no || '',
    design_title: d?.title || '',
  };
}

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const { search = '', design_id = '', party_id = '', from = '', to = '' } = req.query;
    const filter = {};
    if (design_id && mongoose.Types.ObjectId.isValid(design_id)) filter.design_id = design_id;
    if (party_id && mongoose.Types.ObjectId.isValid(party_id)) filter.party_id = party_id;
    if (from || to) {
      filter.entry_date = {};
      if (from) filter.entry_date.$gte = String(from);
      if (to) filter.entry_date.$lte = String(to);
    }

    const [entries, parties, designs] = await Promise.all([
      FabricEntry.find(filter).sort({ entry_date: -1, created_at: -1 }).lean(),
      Party.find().lean(),
      Design.find().lean(),
    ]);

    const partyMap = new Map(parties.map((p) => [p._id.toString(), p]));
    const designMap = new Map(designs.map((d) => [d._id.toString(), d]));

    let rows = await Promise.all(entries.map((e) => formatEntry(e, partyMap, designMap)));

    if (search && String(search).trim()) {
      const q = String(search).trim().toLowerCase();
      rows = rows.filter(
        (r) =>
          r.party_name.toLowerCase().includes(q) ||
          r.design_no.toLowerCase().includes(q) ||
          String(r.bill_no || '').toLowerCase().includes(q) ||
          String(r.notes || '').toLowerCase().includes(q)
      );
    }

    res.json(rows);
  })
);

router.get(
  '/export/csv',
  asyncHandler(async (req, res) => {
    const [entries, parties, designs] = await Promise.all([
      FabricEntry.find().sort({ entry_date: -1, created_at: -1 }).lean(),
      Party.find().lean(),
      Design.find().lean(),
    ]);
    const partyMap = new Map(parties.map((p) => [p._id.toString(), p]));
    const designMap = new Map(designs.map((d) => [d._id.toString(), d]));

    const header = [
      'Date', 'Bill No', 'Party Name', 'Design No', 'Colors (MTR)',
      'Total MTR', 'Fabric Rate', 'Fabric Amount', 'Inner (Astar)', 'Inner Amount',
      'Avg TOP', 'Avg Bottom', 'Avg Dupatta', 'Est Full PCS', 'Custom PCS',
      'Size S', 'Size M', 'Size L', 'Size XL', 'Size XXL',
      'Notes',
    ];
    const lines = [header.map(csvCell).join(',')];
    for (const e of entries) {
      const p = partyMap.get(e.party_id.toString());
      const d = designMap.get(e.design_id.toString());
      const colorText = (e.colors || []).map((c) => `${c.color_name}:${c.meters}`).join(' | ');
      const sb = e.size_breakdown;
      lines.push(
        [
          e.entry_date,
          e.bill_no,
          p?.name || '',
          d?.design_no || '',
          colorText,
          e.total_mtr,
          e.fabric_rate,
          e.fabric_amount,
          e.has_inner ? 'Yes' : 'No',
          e.inner_amount,
          e.avg_top,
          e.avg_bottom,
          e.avg_dupatta,
          e.est_full_pcs,
          e.custom_pcs ?? '',
          ...SIZE_KEYS.map((k) => sb?.pcs?.[k] ?? ''),
          e.notes,
        ]
          .map(csvCell)
          .join(',')
      );
    }

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="fabric-in-report.csv"');
    res.send('\uFEFF' + lines.join('\r\n'));
  })
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const entry = await FabricEntry.findById(req.params.id).lean();
    if (!entry) return res.status(404).json({ error: 'Fabric In entry not found.' });
    res.json(await formatEntry(entry));
  })
);

router.post(
  '/',
  asyncHandler(async (req, res) => {
    const body = req.body || {};
    const entryDate = String(body.entry_date || new Date().toISOString().slice(0, 10)).trim();
    const billNo = String(body.bill_no || '').trim();
    const colors = normalizeColors(body.colors);
    const colorsSum = colors.reduce((acc, c) => acc + c.meters, 0);
    const totalMtr = round2(colorsSum > 0 ? colorsSum : Math.max(0, toNum(body.total_mtr)));

    if (totalMtr <= 0) {
      return res.status(400).json({ error: 'Enter at least one Color MTR row or a valid Total MTR.' });
    }

    const fabricRate = Math.max(0, toNum(body.fabric_rate));
    const avgTop = Math.max(0, toNum(body.avg_top));
    const avgBottom = Math.max(0, toNum(body.avg_bottom));
    const avgDupatta = Math.max(0, toNum(body.avg_dupatta));
    if (avgTop > 10 || avgBottom > 10 || avgDupatta > 10) {
      return res.status(400).json({ error: 'Average (TOP, Bottom, Dupatta) cannot exceed 10 MTR.' });
    }
    const topColor = String(body.top_color || '').trim();
    const bottomColor = String(body.bottom_color || '').trim();
    const dupattaColor = String(body.dupatta_color || '').trim();
    const parseCustomPart = (v) =>
      v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v)) && Number(v) >= 0
        ? Math.round(toNum(v))
        : null;
    const customTopPcs = parseCustomPart(body.custom_top_pcs);
    const customBottomPcs = parseCustomPart(body.custom_bottom_pcs);
    const customDupattaPcs = parseCustomPart(body.custom_dupatta_pcs);
    const customPcs =
      body.custom_pcs !== null && body.custom_pcs !== undefined && body.custom_pcs !== ''
        ? Math.round(toNum(body.custom_pcs))
        : null;
    const hasInner = body.has_inner ? 1 : 0;
    const innerAvg = Math.max(0, toNum(body.inner_avg));
    const innerRate = Math.max(0, toNum(body.inner_rate));
    const innerRateUnit = body.inner_rate_unit === 'PER_PCS' ? 'PER_PCS' : 'PER_MTR';

    const metrics = computeAverages({
      totalMtr,
      avgTop,
      avgBottom,
      avgDupatta,
      customPcs,
      customTopPcs,
      customBottomPcs,
      customDupattaPcs,
      colors,
      topColor,
      bottomColor,
      dupattaColor,
    });
    const normalizedSizes = normalizeSizeBreakdown(
      body.size_breakdown || { mode: 'ratio', ratios: { S: 1, M: 2, L: 2, XL: 1, XXL: 1 } },
      { totalMtr, totalPcs: metrics.effectivePcs, combinedAvg: metrics.combined }
    );
    const fabricAmount = round2(totalMtr * fabricRate);
    const innerAmount = computeInnerAmount({
      hasInner,
      innerAvg,
      innerRate,
      innerRateUnit,
      totalMtr,
      effectivePcs: metrics.effectivePcs,
    });

    const partyId = await resolveParty(body);
    if (!partyId) {
      return res.status(400).json({ error: 'Please select or enter a Party name.' });
    }
    const designId = await resolveDesign(body, metrics, normalizedSizes);
    if (!designId) {
      return res.status(400).json({ error: 'Please select or enter a Design No.' });
    }

    const created = await FabricEntry.create({
      entry_date: entryDate,
      bill_no: billNo,
      party_id: partyId,
      design_id: designId,
      total_mtr: totalMtr,
      fabric_rate: fabricRate,
      fabric_amount: fabricAmount,
      has_inner: hasInner,
      inner_avg: innerAvg,
      inner_rate: innerRate,
      inner_rate_unit: innerRateUnit,
      inner_amount: innerAmount,
      avg_top: avgTop,
      avg_bottom: avgBottom,
      avg_dupatta: avgDupatta,
      top_color: topColor,
      bottom_color: bottomColor,
      dupatta_color: dupattaColor,
      est_full_pcs: metrics.estFullPcs,
      est_top_pcs: metrics.estTopPcs,
      est_bottom_pcs: metrics.estBottomPcs,
      est_dupatta_pcs: metrics.estDupattaPcs,
      custom_top_pcs: customTopPcs,
      custom_bottom_pcs: customBottomPcs,
      custom_dupatta_pcs: customDupattaPcs,
      custom_pcs: customPcs,
      colors,
      size_breakdown: normalizedSizes,
      notes: String(body.notes || '').trim(),
    });

    res.status(201).json(await formatEntry(created.toObject()));
  })
);

router.put(
  '/:id',
  asyncHandler(async (req, res) => {
    const existing = await FabricEntry.findById(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Fabric In entry not found.' });

    const body = req.body || {};
    const entryDate = String(body.entry_date || existing.entry_date).trim();
    const billNo = body.bill_no !== undefined ? String(body.bill_no).trim() : existing.bill_no;
    const colors = body.colors !== undefined ? normalizeColors(body.colors) : existing.colors;
    const colorsSum = colors.reduce((acc, c) => acc + c.meters, 0);
    const totalMtr = round2(colors.length > 0 ? colorsSum : toNum(body.total_mtr, existing.total_mtr));
    if (totalMtr <= 0) {
      return res.status(400).json({ error: 'Total MTR must be greater than 0.' });
    }

    const fabricRate = Math.max(0, toNum(body.fabric_rate, existing.fabric_rate));
    const avgTop = Math.max(0, toNum(body.avg_top, existing.avg_top));
    const avgBottom = Math.max(0, toNum(body.avg_bottom, existing.avg_bottom));
    const avgDupatta = Math.max(0, toNum(body.avg_dupatta, existing.avg_dupatta));
    if (avgTop > 10 || avgBottom > 10 || avgDupatta > 10) {
      return res.status(400).json({ error: 'Average (TOP, Bottom, Dupatta) cannot exceed 10 MTR.' });
    }
    const topColor = body.top_color !== undefined ? String(body.top_color || '').trim() : existing.top_color || '';
    const bottomColor =
      body.bottom_color !== undefined ? String(body.bottom_color || '').trim() : existing.bottom_color || '';
    const dupattaColor =
      body.dupatta_color !== undefined ? String(body.dupatta_color || '').trim() : existing.dupatta_color || '';
    const parseOptPart = (v, fallback) =>
      v === undefined
        ? fallback
        : v === null || v === ''
          ? null
          : Number.isFinite(Number(v)) && Number(v) >= 0
            ? Math.round(toNum(v))
            : null;
    const customTopPcs = parseOptPart(body.custom_top_pcs, existing.custom_top_pcs ?? null);
    const customBottomPcs = parseOptPart(body.custom_bottom_pcs, existing.custom_bottom_pcs ?? null);
    const customDupattaPcs = parseOptPart(body.custom_dupatta_pcs, existing.custom_dupatta_pcs ?? null);
    const customPcs =
      body.custom_pcs === undefined
        ? existing.custom_pcs
        : body.custom_pcs === null || body.custom_pcs === ''
          ? null
          : Math.round(toNum(body.custom_pcs));
    const hasInner = body.has_inner !== undefined ? (body.has_inner ? 1 : 0) : existing.has_inner;
    const innerAvg = Math.max(0, toNum(body.inner_avg, existing.inner_avg));
    const innerRate = Math.max(0, toNum(body.inner_rate, existing.inner_rate));
    const innerRateUnit =
      body.inner_rate_unit === 'PER_PCS' ? 'PER_PCS' : body.inner_rate_unit === 'PER_MTR' ? 'PER_MTR' : existing.inner_rate_unit;

    const metrics = computeAverages({
      totalMtr,
      avgTop,
      avgBottom,
      avgDupatta,
      customPcs,
      customTopPcs,
      customBottomPcs,
      customDupattaPcs,
      colors,
      topColor,
      bottomColor,
      dupattaColor,
    });
    const sizeInput = body.size_breakdown !== undefined ? body.size_breakdown : existing.size_breakdown;
    const normalizedSizes = normalizeSizeBreakdown(sizeInput, {
      totalMtr,
      totalPcs: metrics.effectivePcs,
      combinedAvg: metrics.combined,
    });
    const fabricAmount = round2(totalMtr * fabricRate);
    const innerAmount = computeInnerAmount({
      hasInner,
      innerAvg,
      innerRate,
      innerRateUnit,
      totalMtr,
      effectivePcs: metrics.effectivePcs,
    });

    const partyId = (await resolveParty(body)) || existing.party_id;
    const designId = (await resolveDesign(body, metrics, normalizedSizes)) || existing.design_id;

    existing.entry_date = entryDate;
    existing.bill_no = billNo;
    existing.party_id = partyId;
    existing.design_id = designId;
    existing.total_mtr = totalMtr;
    existing.fabric_rate = fabricRate;
    existing.fabric_amount = fabricAmount;
    existing.has_inner = hasInner;
    existing.inner_avg = innerAvg;
    existing.inner_rate = innerRate;
    existing.inner_rate_unit = innerRateUnit;
    existing.inner_amount = innerAmount;
    existing.avg_top = avgTop;
    existing.avg_bottom = avgBottom;
    existing.avg_dupatta = avgDupatta;
    existing.top_color = topColor;
    existing.bottom_color = bottomColor;
    existing.dupatta_color = dupattaColor;
    existing.est_full_pcs = metrics.estFullPcs;
    existing.est_top_pcs = metrics.estTopPcs;
    existing.est_bottom_pcs = metrics.estBottomPcs;
    existing.est_dupatta_pcs = metrics.estDupattaPcs;
    existing.custom_top_pcs = customTopPcs;
    existing.custom_bottom_pcs = customBottomPcs;
    existing.custom_dupatta_pcs = customDupattaPcs;
    existing.custom_pcs = customPcs;
    existing.colors = colors;
    existing.size_breakdown = normalizedSizes;
    existing.markModified('size_breakdown');
    if (body.notes !== undefined) existing.notes = String(body.notes).trim();

    await existing.save();
    res.json(await formatEntry(existing.toObject()));
  })
);

router.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const deleted = await FabricEntry.findByIdAndDelete(req.params.id);
    if (!deleted) return res.status(404).json({ error: 'Fabric In entry not found.' });
    res.json({ ok: true });
  })
);

module.exports = router;
