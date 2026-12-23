const express = require('express');
const { Party, Worker, FabricEntry, WorkTransaction, Design, DesignWorkStage } = require('../models');
const { toNum, round2 } = require('../utils');

const router = express.Router();
const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// ---------- PARTIES ----------
router.get(
  '/parties',
  asyncHandler(async (req, res) => {
    const [parties, entries] = await Promise.all([
      Party.find().sort({ name: 1 }).lean(),
      FabricEntry.find().select('party_id total_mtr fabric_amount').lean(),
    ]);

    const agg = new Map();
    for (const e of entries) {
      const k = e.party_id.toString();
      const prev = agg.get(k) || { entry_count: 0, total_mtr: 0, total_amount: 0 };
      prev.entry_count += 1;
      prev.total_mtr += toNum(e.total_mtr);
      prev.total_amount += toNum(e.fabric_amount);
      agg.set(k, prev);
    }

    res.json(
      parties.map((p) => {
        const id = p._id.toString();
        const s = agg.get(id) || { entry_count: 0, total_mtr: 0, total_amount: 0 };
        return {
          ...p,
          id,
          _id: undefined,
          entry_count: s.entry_count,
          total_mtr: round2(s.total_mtr),
          total_amount: round2(s.total_amount),
        };
      })
    );
  })
);

router.post(
  '/parties',
  asyncHandler(async (req, res) => {
    const { name, name_gu = '', phone = '', city = '', gst_no = '', notes = '' } = req.body || {};
    if (!name || !String(name).trim()) {
      return res.status(400).json({ error: 'Party name is required.' });
    }
    const cleanName = String(name).trim();
    try {
      const doc = await Party.create({
        name: cleanName,
        name_key: cleanName.toLowerCase(),
        name_gu: String(name_gu).trim(),
        phone: String(phone).trim(),
        city: String(city).trim(),
        gst_no: String(gst_no).trim(),
        notes: String(notes).trim(),
      });
      res.status(201).json(doc.toJSON());
    } catch (err) {
      if (err.code === 11000) {
        return res.status(409).json({ error: 'A party with this name already exists.' });
      }
      throw err;
    }
  })
);

router.put(
  '/parties/:id',
  asyncHandler(async (req, res) => {
    const existing = await Party.findById(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Party not found.' });
    const body = req.body || {};
    const name = body.name !== undefined ? String(body.name).trim() : existing.name;
    if (!name) return res.status(400).json({ error: 'Party name is required.' });

    existing.name = name;
    existing.name_key = name.toLowerCase();
    if (body.name_gu !== undefined) existing.name_gu = String(body.name_gu).trim();
    if (body.phone !== undefined) existing.phone = String(body.phone).trim();
    if (body.city !== undefined) existing.city = String(body.city).trim();
    if (body.gst_no !== undefined) existing.gst_no = String(body.gst_no).trim();
    if (body.notes !== undefined) existing.notes = String(body.notes).trim();

    try {
      await existing.save();
      res.json(existing.toJSON());
    } catch (err) {
      if (err.code === 11000) {
        return res.status(409).json({ error: 'A party with this name already exists.' });
      }
      throw err;
    }
  })
);

router.delete(
  '/parties/:id',
  asyncHandler(async (req, res) => {
    const used = await FabricEntry.countDocuments({ party_id: req.params.id });
    if (used > 0) {
      return res.status(409).json({ error: `Cannot delete party with ${used} Fabric In record(s).` });
    }
    const deleted = await Party.findByIdAndDelete(req.params.id);
    if (!deleted) return res.status(404).json({ error: 'Party not found.' });
    res.json({ ok: true });
  })
);

// ---------- WORKERS ----------
router.get(
  '/workers',
  asyncHandler(async (req, res) => {
    const [workers, transactions] = await Promise.all([
      Worker.find().sort({ name: 1 }).lean(),
      WorkTransaction.find().select('worker_id tx_type rate_unit qty total_amount').lean(),
    ]);

    const agg = new Map();
    for (const t of transactions) {
      const k = t.worker_id.toString();
      const prev = agg.get(k) || {
        issued_pcs: 0,
        received_pcs: 0,
        issued_mtr: 0,
        received_mtr: 0,
        payable_amount: 0,
        paid_amount: 0,
        tx_count: 0,
      };
      prev.tx_count += 1;
      if (t.tx_type === 'ISSUE' && t.rate_unit === 'PER_PCS') prev.issued_pcs += toNum(t.qty);
      if (t.tx_type === 'RECEIVE' && t.rate_unit === 'PER_PCS') prev.received_pcs += toNum(t.qty);
      if (t.tx_type === 'ISSUE' && t.rate_unit === 'PER_MTR') prev.issued_mtr += toNum(t.qty);
      if (t.tx_type === 'RECEIVE' && t.rate_unit === 'PER_MTR') prev.received_mtr += toNum(t.qty);
      if (t.tx_type === 'RECEIVE') prev.payable_amount += toNum(t.total_amount);
      if (t.tx_type === 'PAYMENT') prev.paid_amount += toNum(t.total_amount);
      agg.set(k, prev);
    }

    res.json(
      workers.map((w) => {
        const id = w._id.toString();
        const s = agg.get(id) || {
          issued_pcs: 0,
          received_pcs: 0,
          issued_mtr: 0,
          received_mtr: 0,
          payable_amount: 0,
          paid_amount: 0,
          tx_count: 0,
        };
        return {
          ...w,
          id,
          _id: undefined,
          issued_pcs: round2(s.issued_pcs),
          received_pcs: round2(s.received_pcs),
          issued_mtr: round2(s.issued_mtr),
          received_mtr: round2(s.received_mtr),
          pending_pcs: round2(s.issued_pcs - s.received_pcs),
          pending_mtr: round2(s.issued_mtr - s.received_mtr),
          payable_amount: round2(s.payable_amount),
          paid_amount: round2(s.paid_amount),
          balance_amount: round2(s.payable_amount - s.paid_amount),
          tx_count: s.tx_count,
        };
      })
    );
  })
);

router.get(
  '/workers/:id/ledger',
  asyncHandler(async (req, res) => {
    const worker = await Worker.findById(req.params.id);
    if (!worker) return res.status(404).json({ error: 'Worker not found.' });

    const [txs, designs, stages] = await Promise.all([
      WorkTransaction.find({ worker_id: worker._id }).sort({ tx_date: -1, created_at: -1 }).lean(),
      Design.find().select('design_no').lean(),
      DesignWorkStage.find().select('stage_name work_type').lean(),
    ]);
    const designMap = new Map(designs.map((d) => [d._id.toString(), d]));
    const stageMap = new Map(stages.map((s) => [s._id.toString(), s]));

    const summary = {
      issued_pcs: 0,
      received_pcs: 0,
      issued_mtr: 0,
      received_mtr: 0,
      payable_amount: 0,
      paid_amount: 0,
    };

    const transactions = txs.map((t) => {
      if (t.tx_type === 'ISSUE' && t.rate_unit === 'PER_PCS') summary.issued_pcs += toNum(t.qty);
      if (t.tx_type === 'RECEIVE' && t.rate_unit === 'PER_PCS') summary.received_pcs += toNum(t.qty);
      if (t.tx_type === 'ISSUE' && t.rate_unit === 'PER_MTR') summary.issued_mtr += toNum(t.qty);
      if (t.tx_type === 'RECEIVE' && t.rate_unit === 'PER_MTR') summary.received_mtr += toNum(t.qty);
      if (t.tx_type === 'RECEIVE') summary.payable_amount += toNum(t.total_amount);
      if (t.tx_type === 'PAYMENT') summary.paid_amount += toNum(t.total_amount);

      const d = t.design_id ? designMap.get(t.design_id.toString()) : null;
      const s = t.stage_id ? stageMap.get(t.stage_id.toString()) : null;
      return {
        ...t,
        id: t._id.toString(),
        _id: undefined,
        design_id: t.design_id ? t.design_id.toString() : null,
        stage_id: t.stage_id ? t.stage_id.toString() : null,
        worker_id: t.worker_id.toString(),
        design_no: d?.design_no || '',
        stage_name: s?.stage_name || '',
        work_type: s?.work_type || '',
      };
    });

    summary.pending_pcs = round2(summary.issued_pcs - summary.received_pcs);
    summary.pending_mtr = round2(summary.issued_mtr - summary.received_mtr);
    summary.balance_amount = round2(summary.payable_amount - summary.paid_amount);

    res.json({ worker: worker.toJSON(), summary, transactions });
  })
);

router.post(
  '/workers',
  asyncHandler(async (req, res) => {
    const {
      name,
      name_gu = '',
      specialty = '',
      phone = '',
      default_rate = 0,
      default_rate_unit = 'PER_PCS',
      notes = '',
    } = req.body || {};
    if (!name || !String(name).trim()) {
      return res.status(400).json({ error: 'Worker name is required.' });
    }
    const cleanName = String(name).trim();
    const unit = default_rate_unit === 'PER_MTR' ? 'PER_MTR' : 'PER_PCS';
    try {
      const doc = await Worker.create({
        name: cleanName,
        name_key: cleanName.toLowerCase(),
        name_gu: String(name_gu).trim(),
        specialty: String(specialty).trim(),
        phone: String(phone).trim(),
        default_rate: Math.max(0, toNum(default_rate)),
        default_rate_unit: unit,
        notes: String(notes).trim(),
      });
      res.status(201).json(doc.toJSON());
    } catch (err) {
      if (err.code === 11000) {
        return res.status(409).json({ error: 'A worker with this name already exists.' });
      }
      throw err;
    }
  })
);

router.put(
  '/workers/:id',
  asyncHandler(async (req, res) => {
    const existing = await Worker.findById(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Worker not found.' });
    const body = req.body || {};
    const name = body.name !== undefined ? String(body.name).trim() : existing.name;
    if (!name) return res.status(400).json({ error: 'Worker name is required.' });

    existing.name = name;
    existing.name_key = name.toLowerCase();
    if (body.name_gu !== undefined) existing.name_gu = String(body.name_gu).trim();
    if (body.specialty !== undefined) existing.specialty = String(body.specialty).trim();
    if (body.phone !== undefined) existing.phone = String(body.phone).trim();
    if (body.default_rate !== undefined) existing.default_rate = Math.max(0, toNum(body.default_rate));
    if (body.default_rate_unit !== undefined) {
      existing.default_rate_unit = body.default_rate_unit === 'PER_MTR' ? 'PER_MTR' : 'PER_PCS';
    }
    if (body.notes !== undefined) existing.notes = String(body.notes).trim();

    try {
      await existing.save();
      res.json(existing.toJSON());
    } catch (err) {
      if (err.code === 11000) {
        return res.status(409).json({ error: 'A worker with this name already exists.' });
      }
      throw err;
    }
  })
);

router.delete(
  '/workers/:id',
  asyncHandler(async (req, res) => {
    const used = await WorkTransaction.countDocuments({ worker_id: req.params.id });
    if (used > 0) {
      return res.status(409).json({ error: `Cannot delete worker with ${used} transaction(s).` });
    }
    const deleted = await Worker.findByIdAndDelete(req.params.id);
    if (!deleted) return res.status(404).json({ error: 'Worker not found.' });
    res.json({ ok: true });
  })
);

module.exports = router;
