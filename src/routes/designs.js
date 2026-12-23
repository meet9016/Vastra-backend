const express = require('express');
const { mongoose, Design, DesignWorkStage, FabricEntry, Party, Worker, WorkTransaction } = require('../models');
const { SIZE_KEYS, toNum, round2, computeAverages, normalizeSizeBreakdown } = require('../utils');

const router = express.Router();
const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

function buildDesignCosting(design, stages, totalMtr) {
  const avg = computeAverages({
    totalMtr,
    avgTop: design.avg_top,
    avgBottom: design.avg_bottom,
    avgDupatta: design.avg_dupatta,
    customPcs: design.planned_pcs,
  });
  const fabricPerPc = round2(avg.combined * toNum(design.fabric_rate));
  const innerPerPc = design.has_inner
    ? design.inner_rate_unit === 'PER_PCS'
      ? round2(toNum(design.inner_rate))
      : round2(toNum(design.inner_avg) * toNum(design.inner_rate))
    : 0;

  let workPerPc = 0;
  for (const s of stages) {
    if (s.rate_unit === 'PER_MTR') {
      workPerPc += toNum(s.rate) * (avg.combined > 0 ? avg.combined : 1);
    } else {
      workPerPc += toNum(s.rate);
    }
  }
  workPerPc = round2(workPerPc);

  return {
    ...avg,
    fabric_per_pc: fabricPerPc,
    inner_per_pc: innerPerPc,
    work_per_pc: workPerPc,
    total_per_pc: round2(fabricPerPc + innerPerPc + workPerPc),
  };
}

function enrichStages(stages, workerMap, txList) {
  const stageTxAgg = new Map();
  for (const t of txList) {
    if (!t.stage_id) continue;
    const k = t.stage_id.toString();
    const prev = stageTxAgg.get(k) || { issued_qty: 0, received_qty: 0, damage_qty: 0 };
    if (t.tx_type === 'ISSUE') prev.issued_qty += toNum(t.qty);
    if (t.tx_type === 'RECEIVE') {
      prev.received_qty += toNum(t.qty);
      prev.damage_qty += toNum(t.damage_qty);
    }
    stageTxAgg.set(k, prev);
  }
  return stages
    .sort((a, b) => a.stage_order - b.stage_order)
    .map((s) => {
      const id = s._id.toString();
      const w = s.worker_id ? workerMap.get(s.worker_id.toString()) : null;
      const agg = stageTxAgg.get(id) || { issued_qty: 0, received_qty: 0, damage_qty: 0 };
      return {
        ...s,
        id,
        _id: undefined,
        design_id: s.design_id.toString(),
        worker_id: s.worker_id ? s.worker_id.toString() : null,
        worker_name: w?.name || '',
        worker_name_gu: w?.name_gu || '',
        issued_qty: round2(agg.issued_qty),
        received_qty: round2(agg.received_qty),
        damage_qty: round2(agg.damage_qty),
      };
    });
}

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const q = String(req.query.search || '').trim();
    const status = String(req.query.status || '').trim().toUpperCase();
    const filter = {};
    if (q) {
      filter.$or = [
        { design_no: { $regex: q, $options: 'i' } },
        { title: { $regex: q, $options: 'i' } },
      ];
    }
    if (['ACTIVE', 'IN_WORK', 'COMPLETED'].includes(status)) {
      filter.status = status;
    }

    const [designs, entries, stages, workers, txs] = await Promise.all([
      Design.find(filter).sort({ updated_at: -1, created_at: -1 }).lean(),
      FabricEntry.find().lean(),
      DesignWorkStage.find().lean(),
      Worker.find().lean(),
      WorkTransaction.find().lean(),
    ]);

    const workerMap = new Map(workers.map((w) => [w._id.toString(), w]));
    const entriesByDesign = new Map();
    for (const e of entries) {
      const k = e.design_id.toString();
      if (!entriesByDesign.has(k)) entriesByDesign.set(k, []);
      entriesByDesign.get(k).push(e);
    }
    const stagesByDesign = new Map();
    for (const s of stages) {
      const k = s.design_id.toString();
      if (!stagesByDesign.has(k)) stagesByDesign.set(k, []);
      stagesByDesign.get(k).push(s);
    }
    const txsByDesign = new Map();
    for (const t of txs) {
      if (!t.design_id) continue;
      const k = t.design_id.toString();
      if (!txsByDesign.has(k)) txsByDesign.set(k, []);
      txsByDesign.get(k).push(t);
    }

    const rows = designs.map((d) => {
      const id = d._id.toString();
      const dEntries = entriesByDesign.get(id) || [];
      const dTxs = txsByDesign.get(id) || [];
      const dStages = enrichStages(stagesByDesign.get(id) || [], workerMap, dTxs);

      let totalMtr = 0;
      let totalFabricAmount = 0;
      let totalInnerAmount = 0;
      const sizeTotals = { S: 0, M: 0, L: 0, XL: 0, XXL: 0 };
      let hasSizes = false;

      for (const e of dEntries) {
        totalMtr += toNum(e.total_mtr);
        totalFabricAmount += toNum(e.fabric_amount);
        totalInnerAmount += toNum(e.inner_amount);
        if (e.size_breakdown?.pcs) {
          hasSizes = true;
          for (const k of SIZE_KEYS) {
            sizeTotals[k] += Math.round(toNum(e.size_breakdown.pcs[k], 0));
          }
        }
      }

      let issuedPcs = 0;
      let receivedPcs = 0;
      let issuedMtr = 0;
      let receivedMtr = 0;
      for (const t of dTxs) {
        if (t.tx_type === 'ISSUE' && t.rate_unit === 'PER_PCS') issuedPcs += toNum(t.qty);
        if (t.tx_type === 'RECEIVE' && t.rate_unit === 'PER_PCS') receivedPcs += toNum(t.qty);
        if (t.tx_type === 'ISSUE' && t.rate_unit === 'PER_MTR') issuedMtr += toNum(t.qty);
        if (t.tx_type === 'RECEIVE' && t.rate_unit === 'PER_MTR') receivedMtr += toNum(t.qty);
      }

      const costing = buildDesignCosting(d, dStages, totalMtr);
      const rawSize = d.size_breakdown || { mode: 'ratio', ratios: { S: 1, M: 2, L: 2, XL: 1, XXL: 1 } };
      const size_breakdown = normalizeSizeBreakdown(rawSize, {
        totalMtr,
        totalPcs: costing.effectivePcs,
        combinedAvg: costing.combined,
      });

      return {
        ...d,
        id,
        _id: undefined,
        total_mtr: round2(totalMtr),
        total_fabric_amount: round2(totalFabricAmount),
        total_inner_amount: round2(totalInnerAmount),
        bill_count: dEntries.length,
        issued_pcs: round2(issuedPcs),
        received_pcs: round2(receivedPcs),
        pending_pcs: round2(issuedPcs - receivedPcs),
        issued_mtr: round2(issuedMtr),
        received_mtr: round2(receivedMtr),
        pending_mtr: round2(issuedMtr - receivedMtr),
        size_breakdown,
        size_totals: hasSizes ? sizeTotals : null,
        stages: dStages,
        costing,
      };
    });

    res.json(rows);
  })
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const design = await Design.findById(req.params.id).lean();
    if (!design) return res.status(404).json({ error: 'Design not found.' });

    const [entries, stagesRaw, txsRaw, parties, workers] = await Promise.all([
      FabricEntry.find({ design_id: design._id }).sort({ entry_date: -1, created_at: -1 }).lean(),
      DesignWorkStage.find({ design_id: design._id }).sort({ stage_order: 1 }).lean(),
      WorkTransaction.find({ design_id: design._id }).sort({ tx_date: -1, created_at: -1 }).lean(),
      Party.find().lean(),
      Worker.find().lean(),
    ]);

    const partyMap = new Map(parties.map((p) => [p._id.toString(), p]));
    const workerMap = new Map(workers.map((w) => [w._id.toString(), w]));
    const stageMap = new Map(stagesRaw.map((s) => [s._id.toString(), s]));

    const colorTotalsMap = new Map();
    const sizeTotals = { S: 0, M: 0, L: 0, XL: 0, XXL: 0 };
    let hasSizes = false;
    let totalMtr = 0;
    let totalFabricAmount = 0;
    let totalInnerAmount = 0;

    const enrichedEntries = entries.map((e) => {
      totalMtr += toNum(e.total_mtr);
      totalFabricAmount += toNum(e.fabric_amount);
      totalInnerAmount += toNum(e.inner_amount);
      if (e.size_breakdown?.pcs) {
        hasSizes = true;
        for (const k of SIZE_KEYS) {
          sizeTotals[k] += Math.round(toNum(e.size_breakdown.pcs[k], 0));
        }
      }
      for (const c of e.colors || []) {
        const key = c.color_name.trim().toLowerCase();
        const prev = colorTotalsMap.get(key) || { color_name: c.color_name, color_hex: c.color_hex, meters: 0 };
        prev.meters = round2(prev.meters + toNum(c.meters));
        colorTotalsMap.set(key, prev);
      }
      const p = partyMap.get(e.party_id.toString());
      return {
        ...e,
        id: e._id.toString(),
        _id: undefined,
        party_id: e.party_id.toString(),
        design_id: e.design_id.toString(),
        party_name: p?.name || '',
        party_name_gu: p?.name_gu || '',
      };
    });

    const stages = enrichStages(stagesRaw, workerMap, txsRaw);
    const transactions = txsRaw.map((t) => {
      const w = workerMap.get(t.worker_id.toString());
      const s = t.stage_id ? stageMap.get(t.stage_id.toString()) : null;
      return {
        ...t,
        id: t._id.toString(),
        _id: undefined,
        design_id: t.design_id ? t.design_id.toString() : null,
        stage_id: t.stage_id ? t.stage_id.toString() : null,
        worker_id: t.worker_id.toString(),
        worker_name: w?.name || '',
        worker_name_gu: w?.name_gu || '',
        stage_name: s?.stage_name || '',
        work_type: s?.work_type || '',
      };
    });

    const costing = buildDesignCosting(design, stages, totalMtr);
    const rawSize = design.size_breakdown || { mode: 'ratio', ratios: { S: 1, M: 2, L: 2, XL: 1, XXL: 1 } };
    const size_breakdown = normalizeSizeBreakdown(rawSize, {
      totalMtr,
      totalPcs: costing.effectivePcs,
      combinedAvg: costing.combined,
    });

    res.json({
      ...design,
      id: design._id.toString(),
      _id: undefined,
      total_mtr: round2(totalMtr),
      total_fabric_amount: round2(totalFabricAmount),
      total_inner_amount: round2(totalInnerAmount),
      color_totals: Array.from(colorTotalsMap.values()).sort((a, b) => b.meters - a.meters),
      size_breakdown,
      size_totals: hasSizes ? sizeTotals : null,
      stages,
      costing,
      fabric_entries: enrichedEntries,
      transactions,
    });
  })
);

router.post(
  '/',
  asyncHandler(async (req, res) => {
    const body = req.body || {};
    if (!body.design_no || !String(body.design_no).trim()) {
      return res.status(400).json({ error: 'Design No. is required.' });
    }
    const dNo = String(body.design_no).trim();
    const safeStatus = ['ACTIVE', 'IN_WORK', 'COMPLETED'].includes(body.status) ? body.status : 'ACTIVE';
    const safeInnerUnit = body.inner_rate_unit === 'PER_PCS' ? 'PER_PCS' : 'PER_MTR';
    try {
      const doc = await Design.create({
        design_no: dNo,
        design_no_key: dNo.toLowerCase(),
        title: String(body.title || '').trim(),
        avg_top: Math.max(0, toNum(body.avg_top)),
        avg_bottom: Math.max(0, toNum(body.avg_bottom)),
        avg_dupatta: Math.max(0, toNum(body.avg_dupatta)),
        has_inner: body.has_inner ? 1 : 0,
        inner_avg: Math.max(0, toNum(body.inner_avg)),
        inner_rate: Math.max(0, toNum(body.inner_rate)),
        inner_rate_unit: safeInnerUnit,
        fabric_rate: Math.max(0, toNum(body.fabric_rate)),
        planned_pcs: body.planned_pcs !== null && body.planned_pcs !== '' && body.planned_pcs !== undefined ? Math.round(toNum(body.planned_pcs)) : null,
        size_breakdown: body.size_breakdown || { mode: 'ratio', ratios: { S: 1, M: 2, L: 2, XL: 1, XXL: 1 } },
        status: safeStatus,
        notes: String(body.notes || '').trim(),
      });
      res.status(201).json(doc.toJSON());
    } catch (err) {
      if (err.code === 11000) {
        return res.status(409).json({ error: 'This Design No. already exists.' });
      }
      throw err;
    }
  })
);

router.put(
  '/:id',
  asyncHandler(async (req, res) => {
    const existing = await Design.findById(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Design not found.' });
    const body = req.body || {};
    const dNo = body.design_no !== undefined ? String(body.design_no).trim() : existing.design_no;
    if (!dNo) return res.status(400).json({ error: 'Design No. is required.' });

    existing.design_no = dNo;
    existing.design_no_key = dNo.toLowerCase();
    if (body.title !== undefined) existing.title = String(body.title).trim();
    if (body.avg_top !== undefined) existing.avg_top = Math.max(0, toNum(body.avg_top));
    if (body.avg_bottom !== undefined) existing.avg_bottom = Math.max(0, toNum(body.avg_bottom));
    if (body.avg_dupatta !== undefined) existing.avg_dupatta = Math.max(0, toNum(body.avg_dupatta));
    if (body.has_inner !== undefined) existing.has_inner = body.has_inner ? 1 : 0;
    if (body.inner_avg !== undefined) existing.inner_avg = Math.max(0, toNum(body.inner_avg));
    if (body.inner_rate !== undefined) existing.inner_rate = Math.max(0, toNum(body.inner_rate));
    if (body.inner_rate_unit !== undefined) {
      existing.inner_rate_unit = body.inner_rate_unit === 'PER_PCS' ? 'PER_PCS' : 'PER_MTR';
    }
    if (body.fabric_rate !== undefined) existing.fabric_rate = Math.max(0, toNum(body.fabric_rate));
    if (body.planned_pcs !== undefined) {
      existing.planned_pcs = body.planned_pcs === null || body.planned_pcs === '' ? null : Math.round(toNum(body.planned_pcs));
    }
    if (body.size_breakdown !== undefined) {
      existing.size_breakdown = body.size_breakdown;
      existing.markModified('size_breakdown');
    }
    if (['ACTIVE', 'IN_WORK', 'COMPLETED'].includes(body.status)) existing.status = body.status;
    if (body.notes !== undefined) existing.notes = String(body.notes).trim();

    try {
      await existing.save();
      res.json(existing.toJSON());
    } catch (err) {
      if (err.code === 11000) {
        return res.status(409).json({ error: 'This Design No. already exists.' });
      }
      throw err;
    }
  })
);

router.put(
  '/:id/stages',
  asyncHandler(async (req, res) => {
    const design = await Design.findById(req.params.id);
    if (!design) return res.status(404).json({ error: 'Design not found.' });

    const stages = Array.isArray(req.body?.stages) ? req.body.stages : null;
    if (!stages) return res.status(400).json({ error: 'stages array is required.' });

    const existing = await DesignWorkStage.find({ design_id: design._id });
    const existingIds = new Set(existing.map((s) => s._id.toString()));
    const keptIds = new Set();

    for (let idx = 0; idx < stages.length; idx++) {
      const s = stages[idx];
      const payload = {
        design_id: design._id,
        stage_order: idx + 1,
        stage_name: String(s.stage_name || `Work - ${idx + 1}`).trim(),
        worker_id: s.worker_id && mongoose.Types.ObjectId.isValid(s.worker_id) ? s.worker_id : null,
        work_type: String(s.work_type || '').trim(),
        rate: Math.max(0, toNum(s.rate)),
        rate_unit: s.rate_unit === 'PER_MTR' ? 'PER_MTR' : 'PER_PCS',
        notes: String(s.notes || '').trim(),
      };

      if (s.id && existingIds.has(String(s.id))) {
        await DesignWorkStage.findByIdAndUpdate(s.id, payload);
        keptIds.add(String(s.id));
      } else {
        const created = await DesignWorkStage.create(payload);
        keptIds.add(created._id.toString());
      }
    }

    for (const oldId of existingIds) {
      if (!keptIds.has(oldId)) {
        await DesignWorkStage.findByIdAndDelete(oldId);
      }
    }

    design.updated_at = new Date();
    await design.save();

    const [updatedStages, workers, txs] = await Promise.all([
      DesignWorkStage.find({ design_id: design._id }).lean(),
      Worker.find().lean(),
      WorkTransaction.find({ design_id: design._id }).lean(),
    ]);
    const workerMap = new Map(workers.map((w) => [w._id.toString(), w]));
    res.json({ stages: enrichStages(updatedStages, workerMap, txs) });
  })
);

router.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const entryCount = await FabricEntry.countDocuments({ design_id: req.params.id });
    if (entryCount > 0) {
      return res.status(409).json({ error: `Cannot delete design with ${entryCount} Fabric In bill(s).` });
    }
    const deleted = await Design.findByIdAndDelete(req.params.id);
    if (!deleted) return res.status(404).json({ error: 'Design not found.' });
    await DesignWorkStage.deleteMany({ design_id: req.params.id });
    res.json({ ok: true });
  })
);

module.exports = router;
