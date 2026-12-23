const express = require('express');
const { Party, Worker, Design, DesignWorkStage, FabricEntry, WorkTransaction } = require('../models');
const { SIZE_KEYS, toNum, round2, normalizeSizeBreakdown } = require('../utils');

const router = express.Router();

const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const [entries, designs, workers, stages, transactions, parties] = await Promise.all([
      FabricEntry.find().sort({ entry_date: -1, created_at: -1 }).lean(),
      Design.find().sort({ updated_at: -1, created_at: -1 }).lean(),
      Worker.find().sort({ name: 1 }).lean(),
      DesignWorkStage.find().lean(),
      WorkTransaction.find().sort({ tx_date: -1, created_at: -1 }).lean(),
      Party.find().lean(),
    ]);

    const partyById = new Map(parties.map((p) => [p._id.toString(), p]));
    const designById = new Map(designs.map((d) => [d._id.toString(), d]));
    const workerById = new Map(workers.map((w) => [w._id.toString(), w]));
    const stageById = new Map(stages.map((s) => [s._id.toString(), s]));

    let totalMtr = 0;
    let totalFabricAmount = 0;
    let totalInnerAmount = 0;
    let totalPlannedPcs = 0;
    const designFabricAgg = new Map();

    for (const e of entries) {
      totalMtr += toNum(e.total_mtr);
      totalFabricAmount += toNum(e.fabric_amount);
      totalInnerAmount += toNum(e.inner_amount);
      totalPlannedPcs += toNum(e.custom_pcs && e.custom_pcs > 0 ? e.custom_pcs : e.est_full_pcs);

      const dKey = e.design_id.toString();
      const prev = designFabricAgg.get(dKey) || {
        total_mtr: 0,
        total_fabric_amount: 0,
        total_inner_amount: 0,
        bill_count: 0,
        size_totals: { S: 0, M: 0, L: 0, XL: 0, XXL: 0 },
        has_sizes: false,
      };
      prev.total_mtr += toNum(e.total_mtr);
      prev.total_fabric_amount += toNum(e.fabric_amount);
      prev.total_inner_amount += toNum(e.inner_amount);
      prev.bill_count += 1;
      if (e.size_breakdown?.pcs) {
        prev.has_sizes = true;
        for (const k of SIZE_KEYS) {
          prev.size_totals[k] += Math.round(toNum(e.size_breakdown.pcs[k], 0));
        }
      }
      designFabricAgg.set(dKey, prev);
    }

    const stageCountByDesign = new Map();
    for (const s of stages) {
      const k = s.design_id.toString();
      stageCountByDesign.set(k, (stageCountByDesign.get(k) || 0) + 1);
    }

    let issuedPcs = 0;
    let receivedPcs = 0;
    let issuedMtr = 0;
    let receivedMtr = 0;
    let payableAmount = 0;
    let paidAmount = 0;

    const designTxAgg = new Map();
    const workerTxAgg = new Map();

    for (const t of transactions) {
      const qty = toNum(t.qty);
      const amt = toNum(t.total_amount);

      if (t.tx_type === 'ISSUE' && t.rate_unit === 'PER_PCS') issuedPcs += qty;
      if (t.tx_type === 'RECEIVE' && t.rate_unit === 'PER_PCS') receivedPcs += qty;
      if (t.tx_type === 'ISSUE' && t.rate_unit === 'PER_MTR') issuedMtr += qty;
      if (t.tx_type === 'RECEIVE' && t.rate_unit === 'PER_MTR') receivedMtr += qty;
      if (t.tx_type === 'RECEIVE') payableAmount += amt;
      if (t.tx_type === 'PAYMENT') paidAmount += amt;

      if (t.design_id) {
        const dk = t.design_id.toString();
        const prev = designTxAgg.get(dk) || { issued_pcs: 0, received_pcs: 0, issued_mtr: 0, received_mtr: 0 };
        if (t.tx_type === 'ISSUE' && t.rate_unit === 'PER_PCS') prev.issued_pcs += qty;
        if (t.tx_type === 'RECEIVE' && t.rate_unit === 'PER_PCS') prev.received_pcs += qty;
        if (t.tx_type === 'ISSUE' && t.rate_unit === 'PER_MTR') prev.issued_mtr += qty;
        if (t.tx_type === 'RECEIVE' && t.rate_unit === 'PER_MTR') prev.received_mtr += qty;
        designTxAgg.set(dk, prev);
      }

      const wk = t.worker_id.toString();
      const wPrev = workerTxAgg.get(wk) || {
        issued_pcs: 0,
        received_pcs: 0,
        issued_mtr: 0,
        received_mtr: 0,
        payable_amount: 0,
        paid_amount: 0,
      };
      if (t.tx_type === 'ISSUE' && t.rate_unit === 'PER_PCS') wPrev.issued_pcs += qty;
      if (t.tx_type === 'RECEIVE' && t.rate_unit === 'PER_PCS') wPrev.received_pcs += qty;
      if (t.tx_type === 'ISSUE' && t.rate_unit === 'PER_MTR') wPrev.issued_mtr += qty;
      if (t.tx_type === 'RECEIVE' && t.rate_unit === 'PER_MTR') wPrev.received_mtr += qty;
      if (t.tx_type === 'RECEIVE') wPrev.payable_amount += amt;
      if (t.tx_type === 'PAYMENT') wPrev.paid_amount += amt;
      workerTxAgg.set(wk, wPrev);
    }

    const designList = designs.slice(0, 6).map((d) => {
      const id = d._id.toString();
      const fAgg = designFabricAgg.get(id) || {
        total_mtr: 0,
        total_fabric_amount: 0,
        total_inner_amount: 0,
        bill_count: 0,
        size_totals: null,
        has_sizes: false,
      };
      const tAgg = designTxAgg.get(id) || { issued_pcs: 0, received_pcs: 0, issued_mtr: 0, received_mtr: 0 };
      const combinedAvg = round2(toNum(d.avg_top) + toNum(d.avg_bottom) + toNum(d.avg_dupatta));
      const fallbackSizes = d.size_breakdown
        ? normalizeSizeBreakdown(d.size_breakdown, {
            totalMtr: fAgg.total_mtr,
            totalPcs: d.planned_pcs || 0,
            combinedAvg,
          })?.pcs
        : null;
      return {
        ...d,
        id,
        _id: undefined,
        total_mtr: round2(fAgg.total_mtr),
        total_fabric_amount: round2(fAgg.total_fabric_amount),
        total_inner_amount: round2(fAgg.total_inner_amount),
        bill_count: fAgg.bill_count,
        stage_count: stageCountByDesign.get(id) || 0,
        issued_pcs: round2(tAgg.issued_pcs),
        received_pcs: round2(tAgg.received_pcs),
        issued_mtr: round2(tAgg.issued_mtr),
        received_mtr: round2(tAgg.received_mtr),
        size_totals: fAgg.has_sizes ? fAgg.size_totals : fallbackSizes,
      };
    });

    const workerBalances = workers
      .map((w) => {
        const id = w._id.toString();
        const agg = workerTxAgg.get(id) || {
          issued_pcs: 0,
          received_pcs: 0,
          issued_mtr: 0,
          received_mtr: 0,
          payable_amount: 0,
          paid_amount: 0,
        };
        return {
          id,
          name: w.name,
          name_gu: w.name_gu || '',
          specialty: w.specialty || '',
          issued_pcs: round2(agg.issued_pcs),
          received_pcs: round2(agg.received_pcs),
          issued_mtr: round2(agg.issued_mtr),
          received_mtr: round2(agg.received_mtr),
          pending_pcs: round2(agg.issued_pcs - agg.received_pcs),
          pending_mtr: round2(agg.issued_mtr - agg.received_mtr),
          payable_amount: round2(agg.payable_amount),
          paid_amount: round2(agg.paid_amount),
          balance_amount: round2(agg.payable_amount - agg.paid_amount),
        };
      })
      .sort((a, b) => b.balance_amount - a.balance_amount || a.name.localeCompare(b.name));

    const recentTx = transactions.slice(0, 6).map((t) => {
      const w = workerById.get(t.worker_id.toString());
      const d = t.design_id ? designById.get(t.design_id.toString()) : null;
      const s = t.stage_id ? stageById.get(t.stage_id.toString()) : null;
      return {
        ...t,
        id: t._id.toString(),
        _id: undefined,
        design_id: t.design_id ? t.design_id.toString() : null,
        stage_id: t.stage_id ? t.stage_id.toString() : null,
        worker_id: t.worker_id.toString(),
        design_no: d?.design_no || '',
        worker_name: w?.name || '',
        worker_name_gu: w?.name_gu || '',
        stage_name: s?.stage_name || '',
        work_type: s?.work_type || '',
      };
    });

    const recentFabric = entries.slice(0, 5).map((e) => {
      const p = partyById.get(e.party_id.toString());
      const d = designById.get(e.design_id.toString());
      return {
        ...e,
        id: e._id.toString(),
        _id: undefined,
        party_id: e.party_id.toString(),
        design_id: e.design_id.toString(),
        party_name: p?.name || '',
        party_name_gu: p?.name_gu || '',
        design_no: d?.design_no || '',
      };
    });

    res.json({
      kpis: {
        design_count: designs.length,
        entry_count: entries.length,
        total_mtr: round2(totalMtr),
        total_fabric_amount: round2(totalFabricAmount),
        total_inner_amount: round2(totalInnerAmount),
        total_planned_pcs: Math.round(totalPlannedPcs),
        issued_pcs: round2(issuedPcs),
        received_pcs: round2(receivedPcs),
        pending_pcs: round2(issuedPcs - receivedPcs),
        pending_mtr: round2(issuedMtr - receivedMtr),
        payable_amount: round2(payableAmount),
        paid_amount: round2(paidAmount),
        balance_amount: round2(payableAmount - paidAmount),
      },
      designs: designList,
      worker_balances: workerBalances,
      recent_transactions: recentTx,
      recent_fabric: recentFabric,
    });
  })
);

module.exports = router;
