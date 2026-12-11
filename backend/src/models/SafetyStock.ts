import mongoose, { Schema } from 'mongoose';

// Safety → Safety Stock: electrical safety components (LOTO devices, insulated gloves, testers, earthing kits …).
// The stock of an item is the sum of its movements (SafetyTxn) — every receipt, issue, return and correction is kept.

const SafetyItemSchema = new Schema({
  code:      { type: String, required: true, unique: true, trim: true },   // GT-SAF-LPL-00001
  name:      { type: String, required: true, trim: true },
  category:  { type: String, default: 'OTHERS' },
  brand:     { type: String, default: '' },
  modelNo:   { type: String, default: '' },
  hsCode:    { type: String, default: '' },
  unit:      { type: String, default: 'Nos' },
  unitPrice: { type: Number, default: 0 },          // AED — weighted average of the stock on hand
  minStock:  { type: Number, default: 0 },          // re-order level (0 = not set)
  returnable:{ type: Boolean, default: false },     // padlocks, hasps, testers … come back after the job
  location:  { type: String, default: '' },
  supplier:  { type: String, default: '' },
  remarks:   { type: String, default: '' },
  active:    { type: Boolean, default: true },
  // RFQ raised for re-ordering (minimum stock reached); cleared when stock is received above the minimum
  rfqId: { type: String, default: '' }, rfqNo: { type: String, default: '' }, rfqAt: { type: Date },
  createdBy: { type: String, default: '' },
  // own photo (small JPEG data URL, added by the Manager / Deputy) — else the app shows the standard photo of the model no.
  photo:     { type: String, default: '' },
  photoAt:   { type: Date },
  priceRef:  { type: String, default: '' },        // where the unit price came from (price list / quotation no.)
  priceAt:   { type: Date },
}, { timestamps: true });

const SafetyTxnSchema = new Schema({
  txnNo:     { type: String, default: '' },          // ST-2026-001 (all lines saved together share it)
  groupId:   { type: String, default: '' },
  date:      { type: String, default: '' },          // YYYY-MM-DD
  kind:      { type: String, enum: ['Opening', 'Receipt', 'Issue', 'Return', 'Adjustment'], required: true },
  itemId:    { type: String, required: true },
  code:      { type: String, default: '' },
  name:      { type: String, default: '' },
  unit:      { type: String, default: 'Nos' },
  qty:       { type: Number, required: true },       // + into the store, − out of the store
  unitPrice: { type: Number, default: 0 },
  refType:   { type: String, default: '' },          // 'slip'
  refId:     { type: String, default: '' },
  refNo:     { type: String, default: '' },          // slip no. / PO no.
  poNumber:  { type: String, default: '' },
  supplier:  { type: String, default: '' },
  rfqNo:     { type: String, default: '' },
  party:     { type: String, default: '' },          // issued to / returned by
  remarks:   { type: String, default: '' },
  stockAfter:{ type: Number, default: 0 },
  by:        { type: String, default: '' },
}, { timestamps: true });

const SlipLineSchema = new Schema({
  itemId: String, code: String, name: String, unit: String, category: String,
  qty: { type: Number, default: 0 }, unitPrice: { type: Number, default: 0 }, returnedQty: { type: Number, default: 0 }, returnable: { type: Boolean, default: false },
}, { _id: false });

const SafetySlipSchema = new Schema({
  slipNo:        { type: String, required: true },   // SS-2026-001
  date:          { type: String, default: '' },
  lines:         { type: [SlipLineSchema], default: [] },
  issuedToName:  { type: String, default: '' },
  issuedToEmpId: { type: String, default: '' },
  area:          { type: String, default: '' },
  equipment:     { type: String, default: '' },
  purpose:       { type: String, default: '' },
  permitNo:      { type: String, default: '' },      // work permit / LOTO register no.
  returnBy:      { type: String, default: '' },      // expected return date for returnable devices
  remarks:       { type: String, default: '' },
  status:        { type: String, enum: ['Pending approval', 'Issued', 'Partly returned', 'Returned', 'Rejected', 'Cancelled'], default: 'Pending approval' },
  requestedBy:   { type: String, default: '' },
  requestedById: { type: String, default: '' },
  decidedBy:     { type: String, default: '' },
  decidedAt:     { type: Date },
  decisionComment: { type: String, default: '' },
  history:       { type: [{ action: String, by: String, at: Date, comment: String }], default: [] },
}, { timestamps: true });

export const SafetyItem = mongoose.model('SafetyItem', SafetyItemSchema);
export const SafetyTxn = mongoose.model('SafetyTxn', SafetyTxnSchema);
export const SafetySlip = mongoose.model('SafetySlip', SafetySlipSchema);
// one-time jobs already done in this database (e.g. the stock received on 01 Jan 2026)
export const SafetyFlag = mongoose.model('SafetyFlag', new Schema({ key: { type: String, required: true, unique: true }, at: { type: Date, default: Date.now }, note: { type: String, default: '' } }));
