const mongoose = require('mongoose');

const { Schema } = mongoose;

const baseOptions = {
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: false,
  toJSON: {
    virtuals: true,
    transform: (_doc, ret) => {
      ret.id = ret._id.toString();
      delete ret._id;
      return ret;
    },
  },
  toObject: {
    virtuals: true,
    transform: (_doc, ret) => {
      ret.id = ret._id.toString();
      delete ret._id;
      return ret;
    },
  },
};

const PartySchema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    name_key: { type: String, required: true, unique: true, lowercase: true, trim: true },
    name_gu: { type: String, default: '', trim: true },
    phone: { type: String, default: '', trim: true },
    city: { type: String, default: '', trim: true },
    gst_no: { type: String, default: '', trim: true },
    notes: { type: String, default: '', trim: true },
  },
  baseOptions
);

const WorkerSchema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    name_key: { type: String, required: true, unique: true, lowercase: true, trim: true },
    name_gu: { type: String, default: '', trim: true },
    specialty: { type: String, default: '', trim: true },
    phone: { type: String, default: '', trim: true },
    default_rate: { type: Number, default: 0, min: 0 },
    default_rate_unit: { type: String, enum: ['PER_MTR', 'PER_PCS'], default: 'PER_PCS' },
    notes: { type: String, default: '', trim: true },
  },
  baseOptions
);

const DesignSchema = new Schema(
  {
    design_no: { type: String, required: true, trim: true },
    design_no_key: { type: String, required: true, unique: true, lowercase: true, trim: true },
    title: { type: String, default: '', trim: true },
    avg_top: { type: Number, default: 0, min: 0 },
    avg_bottom: { type: Number, default: 0, min: 0 },
    avg_dupatta: { type: Number, default: 0, min: 0 },
    has_inner: { type: Number, default: 0 },
    inner_avg: { type: Number, default: 0, min: 0 },
    inner_rate: { type: Number, default: 0, min: 0 },
    inner_rate_unit: { type: String, enum: ['PER_MTR', 'PER_PCS'], default: 'PER_MTR' },
    fabric_rate: { type: Number, default: 0, min: 0 },
    planned_pcs: { type: Number, default: null },
    size_breakdown: { type: Schema.Types.Mixed, default: null },
    status: { type: String, enum: ['ACTIVE', 'IN_WORK', 'COMPLETED'], default: 'ACTIVE' },
    notes: { type: String, default: '', trim: true },
  },
  baseOptions
);

const DesignWorkStageSchema = new Schema(
  {
    design_id: { type: Schema.Types.ObjectId, ref: 'Design', required: true, index: true },
    stage_order: { type: Number, required: true, default: 1 },
    stage_name: { type: String, required: true, trim: true },
    worker_id: { type: Schema.Types.ObjectId, ref: 'Worker', default: null },
    work_type: { type: String, default: '', trim: true },
    rate: { type: Number, default: 0, min: 0 },
    rate_unit: { type: String, enum: ['PER_MTR', 'PER_PCS'], default: 'PER_PCS' },
    notes: { type: String, default: '', trim: true },
  },
  baseOptions
);

const FabricColorSchema = new Schema(
  {
    color_name: { type: String, required: true, trim: true },
    color_hex: { type: String, default: '#64748b', trim: true },
    meters: { type: Number, required: true, min: 0 },
    parts: { type: [String], default: [] },
  },
  { _id: false }
);

const FabricEntrySchema = new Schema(
  {
    entry_date: { type: String, required: true, index: true },
    bill_no: { type: String, default: '', trim: true },
    party_id: { type: Schema.Types.ObjectId, ref: 'Party', required: true, index: true },
    design_id: { type: Schema.Types.ObjectId, ref: 'Design', required: true, index: true },
    total_mtr: { type: Number, required: true, default: 0, min: 0 },
    fabric_rate: { type: Number, default: 0, min: 0 },
    fabric_amount: { type: Number, default: 0, min: 0 },
    has_inner: { type: Number, default: 0 },
    inner_avg: { type: Number, default: 0, min: 0 },
    inner_rate: { type: Number, default: 0, min: 0 },
    inner_rate_unit: { type: String, enum: ['PER_MTR', 'PER_PCS'], default: 'PER_MTR' },
    inner_amount: { type: Number, default: 0, min: 0 },
    avg_top: { type: Number, default: 0, min: 0 },
    avg_bottom: { type: Number, default: 0, min: 0 },
    avg_dupatta: { type: Number, default: 0, min: 0 },
    top_color: { type: String, default: '', trim: true },
    bottom_color: { type: String, default: '', trim: true },
    dupatta_color: { type: String, default: '', trim: true },
    est_full_pcs: { type: Number, default: 0, min: 0 },
    est_top_pcs: { type: Number, default: 0, min: 0 },
    est_bottom_pcs: { type: Number, default: 0, min: 0 },
    est_dupatta_pcs: { type: Number, default: 0, min: 0 },
    custom_top_pcs: { type: Number, default: null },
    custom_bottom_pcs: { type: Number, default: null },
    custom_dupatta_pcs: { type: Number, default: null },
    custom_pcs: { type: Number, default: null },
    colors: { type: [FabricColorSchema], default: [] },
    size_breakdown: { type: Schema.Types.Mixed, default: null },
    notes: { type: String, default: '', trim: true },
  },
  baseOptions
);

const WorkTransactionSchema = new Schema(
  {
    tx_date: { type: String, required: true, index: true },
    tx_type: { type: String, enum: ['ISSUE', 'RECEIVE', 'PAYMENT'], required: true, index: true },
    challan_no: { type: String, default: '', trim: true },
    design_id: { type: Schema.Types.ObjectId, ref: 'Design', default: null, index: true },
    stage_id: { type: Schema.Types.ObjectId, ref: 'DesignWorkStage', default: null },
    worker_id: { type: Schema.Types.ObjectId, ref: 'Worker', required: true, index: true },
    rate_unit: { type: String, enum: ['PER_MTR', 'PER_PCS', 'AMOUNT'], default: 'PER_PCS' },
    qty: { type: Number, default: 0, min: 0 },
    damage_qty: { type: Number, default: 0, min: 0 },
    rate: { type: Number, default: 0, min: 0 },
    total_amount: { type: Number, default: 0, min: 0 },
    payment_mode: { type: String, default: '', trim: true },
    color_note: { type: String, default: '', trim: true },
    notes: { type: String, default: '', trim: true },
  },
  baseOptions
);

const Party = mongoose.model('Party', PartySchema);
const Worker = mongoose.model('Worker', WorkerSchema);
const Design = mongoose.model('Design', DesignSchema);
const DesignWorkStage = mongoose.model('DesignWorkStage', DesignWorkStageSchema);
const FabricEntry = mongoose.model('FabricEntry', FabricEntrySchema);
const WorkTransaction = mongoose.model('WorkTransaction', WorkTransactionSchema);

module.exports = {
  mongoose,
  Party,
  Worker,
  Design,
  DesignWorkStage,
  FabricEntry,
  WorkTransaction,
};
