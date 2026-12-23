const express = require('express');
const { mongoose, Design, DesignWorkStage, Worker, WorkTransaction } = require('../models');
const { toNum, round2, csvCell } = require('../utils');

const router = express.Router();
const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

async function formatTx(t, designMap, workerMap, stageMap) {
  const d = t.design_id ? (designMap ? designMap.get(t.design_id.toString()) : await Design.findById(t.design_id).lean()) : null;
  const w = workerMap ? workerMap.get(t.worker_id.toString()) : await Worker.findById(t.worker_id).lean();
  const s = t.stage_id ? (stageMap ? stageMap.get(t.stage_id.toString()) : await DesignWorkStage.findById(t.stage_id).lean()) : null;
  const id = (t._id || t.id).toString();
  return {
    ...t,
    id,
    _id: undefined,
    design_id: t.design_id ? t.design_id.toString() : null,
    stage_id: t.stage_id ? t.stage_id.toString() : null,
    worker_id: t.worker_id.toString(),
    design_no: d?.design_no || '',
    design_title: d?.title || '',
    worker_name: w?.name || '',
    worker_name_gu: w?.name_gu || '',
    stage_name: s?.stage_name || '',
    work_type: s?.work_type || '',
  };
}

function parseTxBody(body, existing = null) {
  const txType = String(body.tx_type || existing?.tx_type || 'ISSUE').toUpperCase();
  if (!['ISSUE', 'RECEIVE', 'PAYMENT'].includes(txType)) {
    throw Object.assign(new Error('Invalid transaction type.'), { status: 400 });
  }
  const txDate = String(body.tx_date || existing?.tx_date || new Date().toISOString().slice(0, 10)).trim();
  const workerId = body.worker_id !== undefined ? body.worker_id : existing?.worker_id?.toString();
  if (!workerId || !mongoose.Types.ObjectId.isValid(workerId)) {
    throw Object.assign(new Error('Please select a Work Person.'), { status: 400 });
  }
  const designIdRaw = body.design_id !== undefined ? body.design_id : existing?.design_id?.toString();
  const designId = designIdRaw && mongoose.Types.ObjectId.isValid(designIdRaw) ? designIdRaw : null;
  const stageIdRaw = body.stage_id !== undefined ? body.stage_id : existing?.stage_id?.toString();
  const stageId = stageIdRaw && mongoose.Types.ObjectId.isValid(stageIdRaw) ? stageIdRaw : null;

  let rateUnit = txType === 'PAYMENT' ? 'AMOUNT' : String(body.rate_unit || existing?.rate_unit || 'PER_PCS').toUpperCase();
  if (txType !== 'PAYMENT' && !['PER_MTR', 'PER_PCS'].includes(rateUnit)) {
    rateUnit = 'PER_PCS';
  }

  const qty = txType === 'PAYMENT' ? 0 : Math.max(0, toNum(body.qty, existing?.qty || 0));
  const damageQty = txType === 'RECEIVE' ? Math.max(0, toNum(body.damage_qty, existing?.damage_qty || 0)) : 0;
  const rate = txType === 'PAYMENT' ? 0 : Math.max(0, toNum(body.rate, existing?.rate || 0));
  const totalAmount =
    txType === 'PAYMENT'
      ? round2(Math.max(0, toNum(body.total_amount, existing?.total_amount || 0)))
      : round2(qty * rate);

  if (txType === 'PAYMENT' && totalAmount <= 0) {
    throw Object.assign(new Error('Payment amount must be greater than 0.'), { status: 400 });
  }
  if (txType !== 'PAYMENT' && qty <= 0) {
    throw Object.assign(new Error('Quantity must be greater than 0.'), { status: 400 });
  }

  return {
    tx_date: txDate,
    tx_type: txType,
    challan_no: body.challan_no !== undefined ? String(body.challan_no).trim() : existing?.challan_no || '',
    design_id: designId,
    stage_id: stageId,
    worker_id: workerId,
    rate_unit: rateUnit,
    qty: round2(qty),
    damage_qty: round2(damageQty),
    rate: round2(rate),
    total_amount: totalAmount,
    payment_mode: txType === 'PAYMENT' ? String(body.payment_mode || existing?.payment_mode || 'Cash').trim() : '',
    color_note: body.color_note !== undefined ? String(body.color_note).trim() : existing?.color_note || '',
    notes: body.notes !== undefined ? String(body.notes).trim() : existing?.notes || '',
  };
}

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const { tx_type = '', design_id = '', worker_id = '', search = '', from = '', to = '' } = req.query;
    const filter = {};
    if (['ISSUE', 'RECEIVE', 'PAYMENT'].includes(String(tx_type).toUpperCase())) {
      filter.tx_type = String(tx_type).toUpperCase();
    }
    if (design_id && mongoose.Types.ObjectId.isValid(design_id)) filter.design_id = design_id;
    if (worker_id && mongoose.Types.ObjectId.isValid(worker_id)) filter.worker_id = worker_id;
    if (from || to) {
      filter.tx_date = {};
      if (from) filter.tx_date.$gte = String(from);
      if (to) filter.tx_date.$lte = String(to);
    }

    const [txs, designs, workers, stages] = await Promise.all([
      WorkTransaction.find(filter).sort({ tx_date: -1, created_at: -1 }).lean(),
      Design.find().lean(),
      Worker.find().lean(),
      DesignWorkStage.find().lean(),
    ]);
    const designMap = new Map(designs.map((d) => [d._id.toString(), d]));
    const workerMap = new Map(workers.map((w) => [w._id.toString(), w]));
    const stageMap = new Map(stages.map((s) => [s._id.toString(), s]));

    let rows = await Promise.all(txs.map((t) => formatTx(t, designMap, workerMap, stageMap)));

    if (search && String(search).trim()) {
      const q = String(search).trim().toLowerCase();
      rows = rows.filter(
        (r) =>
          String(r.design_no || '').toLowerCase().includes(q) ||
          String(r.worker_name || '').toLowerCase().includes(q) ||
          String(r.challan_no || '').toLowerCase().includes(q) ||
          String(r.notes || '').toLowerCase().includes(q)
      );
    }

    res.json(rows);
  })
);

router.get(
  '/export/csv',
  asyncHandler(async (req, res) => {
    const [txs, designs, workers, stages] = await Promise.all([
      WorkTransaction.find().sort({ tx_date: -1, created_at: -1 }).lean(),
      Design.find().lean(),
      Worker.find().lean(),
      DesignWorkStage.find().lean(),
    ]);
    const designMap = new Map(designs.map((d) => [d._id.toString(), d]));
    const workerMap = new Map(workers.map((w) => [w._id.toString(), w]));
    const stageMap = new Map(stages.map((s) => [s._id.toString(), s]));

    const header = [
      'Date', 'Type', 'Challan No', 'Design No', 'Work Stage',
      'Work Person', 'Unit', 'Qty', 'Damage Qty', 'Rate', 'Total Amount', 'Payment Mode', 'Color Note', 'Notes',
    ];
    const lines = [header.map(csvCell).join(',')];
    for (const r of txs) {
      const d = r.design_id ? designMap.get(r.design_id.toString()) : null;
      const w = workerMap.get(r.worker_id.toString());
      const s = r.stage_id ? stageMap.get(r.stage_id.toString()) : null;
      lines.push(
        [
          r.tx_date,
          r.tx_type,
          r.challan_no,
          d?.design_no || '',
          s?.stage_name || '',
          w?.name || '',
          r.rate_unit,
          r.qty,
          r.damage_qty,
          r.rate,
          r.total_amount,
          r.payment_mode,
          r.color_note,
          r.notes,
        ]
          .map(csvCell)
          .join(',')
      );
    }

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="issue-receive-jama-ledger.csv"');
    res.send('\uFEFF' + lines.join('\r\n'));
  })
);

router.post(
  '/',
  asyncHandler(async (req, res) => {
    const data = parseTxBody(req.body || {});
    const created = await WorkTransaction.create(data);

    if (data.design_id && data.tx_type === 'ISSUE') {
      await Design.findOneAndUpdate(
        { _id: data.design_id, status: 'ACTIVE' },
        { $set: { status: 'IN_WORK' } }
      );
    }

    res.status(201).json(await formatTx(created.toObject()));
  })
);

router.put(
  '/:id',
  asyncHandler(async (req, res) => {
    const existing = await WorkTransaction.findById(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Transaction not found.' });
    const data = parseTxBody(req.body || {}, existing);
    Object.assign(existing, data);
    await existing.save();
    res.json(await formatTx(existing.toObject()));
  })
);

router.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const deleted = await WorkTransaction.findByIdAndDelete(req.params.id);
    if (!deleted) return res.status(404).json({ error: 'Transaction not found.' });
    res.json({ ok: true });
  })
);

module.exports = router;
