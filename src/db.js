const mongoose = require('mongoose');
const {
  Party,
  Worker,
  Design,
  DesignWorkStage,
  FabricEntry,
  WorkTransaction,
} = require('./models');
const { normalizeSizeBreakdown } = require('./utils');

async function seedIfEmpty() {
  const count = await Design.countDocuments();
  if (count > 0) return;

  console.log('Seeding initial sample data into MongoDB...');

  const [p1, p2, p3] = await Party.insertMany([
    {
      name: 'Laxmi Textile Mill',
      name_key: 'laxmi textile mill',
      name_gu: 'લક્ષ્મી ટેક્સટાઈલ મિલ',
      phone: '98250 11223',
      city: 'Surat',
      gst_no: '24AABCL1234F1Z5',
      notes: 'Grey & dyed fabric supplier',
    },
    {
      name: 'Mahadev Fabrics',
      name_key: 'mahadev fabrics',
      name_gu: 'મહાદેવ ફેબ્રિક્સ',
      phone: '98790 44556',
      city: 'Surat',
      gst_no: '24AABCM5678G1Z2',
      notes: 'Georgette & cotton base',
    },
    {
      name: 'Shree Ganesh Silk',
      name_key: 'shree ganesh silk',
      name_gu: 'શ્રી ગણેશ સિલ્ક',
      phone: '99099 77889',
      city: 'Jetpur',
      gst_no: '',
      notes: 'Printed & dupatta fabric',
    },
  ]);

  const [w1, w2, w3, w4] = await Worker.insertMany([
    {
      name: 'Dineshbhai',
      name_key: 'dineshbhai',
      name_gu: 'દિનેશ',
      specialty: 'Embroidery / Work 1',
      phone: '98251 30101',
      default_rate: 150,
      default_rate_unit: 'PER_PCS',
      notes: 'Primary embroidery karigar',
    },
    {
      name: 'Mohanbhai',
      name_key: 'mohanbhai',
      name_gu: 'મોહન',
      specialty: 'Stitching / Work 2',
      phone: '98252 40202',
      default_rate: 70,
      default_rate_unit: 'PER_PCS',
      notes: 'Full set stitching unit',
    },
    {
      name: 'Rameshbhai',
      name_key: 'rameshbhai',
      name_gu: 'રમેશ',
      specialty: 'Finishing & Packing',
      phone: '98253 50303',
      default_rate: 28,
      default_rate_unit: 'PER_PCS',
      notes: 'Press, thread cut & pack',
    },
    {
      name: 'Suresh Dyeing',
      name_key: 'suresh dyeing',
      name_gu: 'સુરેશ ડાઈંગ',
      specialty: 'Dyeing & Washing',
      phone: '98254 60404',
      default_rate: 18,
      default_rate_unit: 'PER_MTR',
      notes: 'Per meter dyeing work',
    },
  ]);

  const d1103 = await Design.create({
    design_no: '1103',
    design_no_key: '1103',
    title: 'Chanderi Suit Set',
    avg_top: 1.2,
    avg_bottom: 1.4,
    avg_dupatta: 1.15,
    has_inner: 1,
    inner_avg: 1.8,
    inner_rate: 24,
    inner_rate_unit: 'PER_MTR',
    fabric_rate: 115,
    planned_pcs: 222,
    size_breakdown: { mode: 'ratio', ratios: { S: 1, M: 2, L: 2, XL: 1, XXL: 1 } },
    status: 'IN_WORK',
    notes: 'Sample design from notebook Step 1 & Step 2',
  });

  const d1210 = await Design.create({
    design_no: '1210',
    design_no_key: '1210',
    title: 'Cotton Kurti Trio',
    avg_top: 1.2,
    avg_bottom: 1.4,
    avg_dupatta: 1.15,
    has_inner: 0,
    inner_avg: 0,
    inner_rate: 0,
    inner_rate_unit: 'PER_MTR',
    fabric_rate: 92,
    planned_pcs: 400,
    size_breakdown: { mode: 'ratio', ratios: { S: 1, M: 2, L: 2, XL: 1, XXL: 1 } },
    status: 'ACTIVE',
    notes: '1000 MTR bulk fabric inward lot',
  });

  const [s1_1, s1_2, , s2_1] = await DesignWorkStage.insertMany([
    { design_id: d1103._id, stage_order: 1, stage_name: 'Work - 1', worker_id: w1._id, work_type: 'Embroidery', rate: 150, rate_unit: 'PER_PCS', notes: 'Front & sleeve work' },
    { design_id: d1103._id, stage_order: 2, stage_name: 'Work - 2', worker_id: w2._id, work_type: 'Stitching', rate: 70, rate_unit: 'PER_PCS', notes: 'Top + Bottom stitching' },
    { design_id: d1103._id, stage_order: 3, stage_name: 'Work - 3', worker_id: w3._id, work_type: 'Finishing & Packing', rate: 28, rate_unit: 'PER_PCS', notes: 'Final QC & box pack' },
    { design_id: d1210._id, stage_order: 1, stage_name: 'Work - 1', worker_id: w4._id, work_type: 'Dyeing / Wash', rate: 16, rate_unit: 'PER_MTR', notes: 'Color fastness wash' },
    { design_id: d1210._id, stage_order: 2, stage_name: 'Work - 2', worker_id: w1._id, work_type: 'Handwork', rate: 125, rate_unit: 'PER_PCS', notes: 'Neck motif work' },
    { design_id: d1210._id, stage_order: 3, stage_name: 'Work - 3', worker_id: w2._id, work_type: 'Stitching', rate: 65, rate_unit: 'PER_PCS', notes: 'Ready set stitching' },
  ]);

  const sb1 = normalizeSizeBreakdown({ mode: 'ratio', ratios: { S: 1, M: 2, L: 2, XL: 1, XXL: 1 } }, { totalMtr: 832.5, totalPcs: 222, combinedAvg: 3.75 });
  const sb2 = normalizeSizeBreakdown({ mode: 'ratio', ratios: { S: 1, M: 2, L: 2, XL: 1, XXL: 1 } }, { totalMtr: 1000, totalPcs: 400, combinedAvg: 3.75 });
  const sb3 = normalizeSizeBreakdown({ mode: 'ratio', ratios: { S: 1, M: 2, L: 2, XL: 1, XXL: 1 } }, { totalMtr: 120, totalPcs: 32, combinedAvg: 3.75 });

  await FabricEntry.insertMany([
    {
      entry_date: '2026-12-18',
      bill_no: 'LT-408',
      party_id: p1._id,
      design_id: d1103._id,
      total_mtr: 832.5,
      fabric_rate: 115,
      fabric_amount: 832.5 * 115,
      has_inner: 1,
      inner_avg: 1.8,
      inner_rate: 24,
      inner_rate_unit: 'PER_MTR',
      inner_amount: 222 * 1.8 * 24,
      avg_top: 1.2,
      avg_bottom: 1.4,
      avg_dupatta: 1.15,
      est_full_pcs: 222,
      est_top_pcs: 693,
      custom_pcs: 222,
      colors: [
        { color_name: 'Maroon', color_hex: '#7f1d1d', meters: 280.5 },
        { color_name: 'Rama Green', color_hex: '#0f766e', meters: 276 },
        { color_name: 'Mustard', color_hex: '#b45309', meters: 276 },
      ],
      size_breakdown: sb1,
      notes: 'With soft cotton astar (inner)',
    },
    {
      entry_date: '2026-12-20',
      bill_no: 'MF-812',
      party_id: p2._id,
      design_id: d1210._id,
      total_mtr: 1000,
      fabric_rate: 92,
      fabric_amount: 92000,
      has_inner: 0,
      inner_avg: 0,
      inner_rate: 0,
      inner_rate_unit: 'PER_MTR',
      inner_amount: 0,
      avg_top: 1.2,
      avg_bottom: 1.4,
      avg_dupatta: 1.15,
      est_full_pcs: 266,
      est_top_pcs: 833,
      custom_pcs: 400,
      colors: [
        { color_name: 'Rani Pink', color_hex: '#be185d', meters: 300 },
        { color_name: 'Peacock Blue', color_hex: '#0369a1', meters: 250 },
        { color_name: 'Ivory', color_hex: '#e7e5e4', meters: 250 },
        { color_name: 'Navy', color_hex: '#1e3a8a', meters: 200 },
      ],
      size_breakdown: sb2,
      notes: '1000 MTR lot (400 top-only target or 266 full sets)',
    },
    {
      entry_date: '2026-12-21',
      bill_no: '',
      party_id: p3._id,
      design_id: d1103._id,
      total_mtr: 120,
      fabric_rate: 118,
      fabric_amount: 14160,
      has_inner: 1,
      inner_avg: 1.8,
      inner_rate: 24,
      inner_rate_unit: 'PER_MTR',
      inner_amount: 32 * 1.8 * 24,
      avg_top: 1.2,
      avg_bottom: 1.4,
      avg_dupatta: 1.15,
      est_full_pcs: 32,
      est_top_pcs: 100,
      custom_pcs: null,
      colors: [{ color_name: 'Wine', color_hex: '#581c87', meters: 120 }],
      size_breakdown: sb3,
      notes: 'Extra repeat color lot (no bill yet)',
    },
  ]);

  await WorkTransaction.insertMany([
    { tx_date: '2026-12-19', tx_type: 'ISSUE', challan_no: 'CH-101', design_id: d1103._id, stage_id: s1_1._id, worker_id: w1._id, rate_unit: 'PER_PCS', qty: 222, damage_qty: 0, rate: 150, total_amount: 222 * 150, payment_mode: '', color_note: 'Maroon 75, Rama 74, Mustard 73', notes: 'Issued for Work 1 embroidery' },
    { tx_date: '2026-12-21', tx_type: 'RECEIVE', challan_no: 'JR-041', design_id: d1103._id, stage_id: s1_1._id, worker_id: w1._id, rate_unit: 'PER_PCS', qty: 160, damage_qty: 2, rate: 150, total_amount: 160 * 150, payment_mode: '', color_note: 'Maroon 75, Rama 74, Mustard 11', notes: 'Jama received; 62 pcs pending' },
    { tx_date: '2026-12-21', tx_type: 'ISSUE', challan_no: 'CH-102', design_id: d1103._id, stage_id: s1_2._id, worker_id: w2._id, rate_unit: 'PER_PCS', qty: 150, damage_qty: 0, rate: 70, total_amount: 150 * 70, payment_mode: '', color_note: 'Maroon & Rama', notes: 'Sent to Mohanbhai for stitching' },
    { tx_date: '2026-12-22', tx_type: 'RECEIVE', challan_no: 'JR-042', design_id: d1103._id, stage_id: s1_2._id, worker_id: w2._id, rate_unit: 'PER_PCS', qty: 85, damage_qty: 0, rate: 70, total_amount: 85 * 70, payment_mode: '', color_note: 'Maroon 75, Rama 10', notes: 'First stitched lot jama' },
    { tx_date: '2026-12-21', tx_type: 'ISSUE', challan_no: 'CH-103', design_id: d1210._id, stage_id: s2_1._id, worker_id: w4._id, rate_unit: 'PER_MTR', qty: 500, damage_qty: 0, rate: 16, total_amount: 8000, payment_mode: '', color_note: 'Rani Pink & Navy', notes: 'Per meter wash/dyeing issue' },
    { tx_date: '2026-12-22', tx_type: 'RECEIVE', challan_no: 'JR-043', design_id: d1210._id, stage_id: s2_1._id, worker_id: w4._id, rate_unit: 'PER_MTR', qty: 320, damage_qty: 0, rate: 16, total_amount: 5120, payment_mode: '', color_note: 'Rani Pink 300, Navy 20', notes: 'Dyed meters received back' },
  ]);

  console.log('Sample data seeded to MongoDB.');
}

async function connectDB() {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    throw new Error('MONGODB_URI is missing! Add it to server/.env');
  }
  mongoose.set('strictQuery', true);
  await mongoose.connect(uri);
  console.log('Connected to MongoDB:', mongoose.connection.name);
  await seedIfEmpty();
}

module.exports = { connectDB, mongoose };
