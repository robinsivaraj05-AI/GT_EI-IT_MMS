import mongoose, { Schema } from 'mongoose';

// PPE master list — what E&I staff need, how much and how often
const PpeItemSchema = new Schema({
  name:        { type: String, required: true, trim: true },
  category:    { type: String, default: '' },          // Head / Eye & face / Hand / Foot / Body / Hearing / Respiratory / Fall protection / Arc flash / Other
  spec:        { type: String, default: '' },          // standard / rating, e.g. "Class 0, 1000 V AC, IEC 60903"
  unit:        { type: String, default: 'Nos' },       // Nos / Pair / Box / Set
  sized:       { type: Boolean, default: false },      // needs a size (shoes, coverall, gloves)
  sizeType:    { type: String, default: '' },          // shoe / coverall / glove
  qtyPerIssue: { type: Number, default: 1 },           // given per employee each time it is due
  everyMonths: { type: Number, default: 0 },           // replaced every N months (1 = every month, 0 = on request only)
  projectQty:  { type: Number, default: 0 },           // project: qty per person per `projectPer`
  projectPer:  { type: String, enum: ['project', 'month', 'week', 'day', 'none'], default: 'none' },
  active:      { type: Boolean, default: true },
  sortOrder:   { type: Number, default: 0 },
  minStock:    { type: Number, default: 0 },           // department store: re-order level (0 = not set)
  rfqId:       { type: String, default: '' },          // RFQ raised for re-ordering; cleared when stock is received above the minimum
  rfqNo:       { type: String, default: '' },
  rfqAt:       { type: Date },
  remarks:     { type: String, default: '' },
}, { timestamps: true });

const HistorySchema = new Schema({ action: String, by: String, at: { type: Date, default: Date.now }, comment: String }, { _id: false });

// A request sent to the Safety team: monthly (per employee) or for a project (manpower × duration)
const PpeRequestSchema = new Schema({
  requestNo:   { type: String, default: '' },          // PPE-2026-001
  type:        { type: String, enum: ['Monthly', 'Project'], required: true },
  month:       { type: String, default: '' },          // YYYY-MM (monthly)
  // item snapshot so old requests print the same even if the master changes
  items:       { type: [{ itemId: String, name: String, category: String, spec: String, unit: String, _id: false }], default: [] },
  // monthly: one line per employee, qty = { itemId: number }
  lines:       { type: [{ empId: String, empName: String, designation: String, shoeSize: String, coverallSize: String, gloveSize: String, qty: Schema.Types.Mixed, remarks: String, _id: false }], default: [] },
  // project
  project:     { name: String, location: String, manpowerType: String, contractor: String, manpower: Number, startDate: String, endDate: String, days: Number },
  projLines:   { type: [{ itemId: String, name: String, unit: String, spec: String, projectQty: Number, projectPer: String, qty: Number, include: Boolean, _id: false }], default: [] },
  notes:       { type: String, default: '' },
  status:      { type: String, enum: ['Draft', 'Sent', 'Partly received', 'Received', 'Closed'], default: 'Draft' },
  // balance quantities Safety will not supply (rejected) — closes those lines without stock
  rejected:    { type: [{ rid: String, itemId: String, name: String, unit: String, size: String, qty: Number, reason: String, date: String, by: String, _id: false }], default: [] },
  sentTo:      { type: String, default: '' },
  sentCc:      { type: String, default: '' },
  sentAt:      { type: Date },
  receivedAt:  { type: String, default: '' },
  createdBy:   { type: String, default: '' },
  history:     { type: [HistorySchema], default: [] },
}, { timestamps: true });

export const PpeItem = mongoose.model('PpeItem', PpeItemSchema);
export const PpeRequest = mongoose.model('PpeRequest', PpeRequestSchema);

// Standard monthly quantities per employee (+ general stock) — the starting point for every month
export const PpeSetting = mongoose.model('PpeSetting', new Schema({
  key:   { type: String, required: true, unique: true },
  value: { type: Schema.Types.Mixed, default: null },
  updatedBy: { type: String, default: '' },
}, { timestamps: true }));

// Individual / additional PPE request raised by an employee (or for general use); Manager approves and hands over
const PpeIndividualSchema = new Schema({
  reqNo:       { type: String, default: '' },          // PR-2026-001
  empId:       { type: String, default: '' },
  empName:     { type: String, required: true },
  designation: { type: String, default: '' },
  useType:     { type: String, enum: ['Personal', 'General'], default: 'Personal' },
  reason:      { type: String, default: '' },          // Damaged / Lost / Worn out / New joiner / Special job / Visitor / Other
  details:     { type: String, default: '' },
  neededBy:    { type: String, default: '' },
  items:       { type: [{ itemId: String, name: String, unit: String, qty: Number, size: String, special: Boolean, _id: false }], default: [] },
  status:      { type: String, enum: ['Pending', 'Approved', 'Rejected', 'Handed over'], default: 'Pending' },
  decidedBy:   { type: String, default: '' },
  decidedAt:   { type: Date },
  decisionComment: { type: String, default: '' },
  handedOverAt:    { type: String, default: '' },      // YYYY-MM-DD
  handedOverBy:    { type: String, default: '' },
  receivedBy:      { type: String, default: '' },
  raisedBy:    { type: String, default: '' },
  raisedById:  { type: String, default: '' },
  history:     { type: [HistorySchema], default: [] },
}, { timestamps: true });
export const PpeIndividual = mongoose.model('PpeIndividual', PpeIndividualSchema);

// Department PPE store — every movement is one line: receipt (+), issue (−), stock-count adjustment (±).
// Balance per item = sum of qty. Lines saved together (one receipt / one issue) share `groupId`.
const PpeStockTxnSchema = new Schema({
  txnNo:    { type: String, default: '' },               // ST-2026-001 (shared by the lines of one action)
  groupId:  { type: String, default: '' },
  date:     { type: String, required: true },            // YYYY-MM-DD
  kind:     { type: String, enum: ['Receipt', 'Issue', 'Adjustment'], required: true },
  itemId:   { type: String, default: '' },               // PPE master item ('' = special item, matched by name)
  name:     { type: String, required: true },
  unit:     { type: String, default: 'Nos' },
  size:     { type: String, default: '' },
  qty:      { type: Number, required: true },            // + into the store, − out of the store
  source:   { type: String, default: '' },               // Monthly request / Project request / Direct receipt / Employee request / Monthly issue / Issue / Stock count
  refType:  { type: String, default: '' },               // request / individual
  refId:    { type: String, default: '' },
  refNo:    { type: String, default: '' },
  party:    { type: String, default: '' },               // received from (Safety, supplier) / issued to (employee)
  empId:    { type: String, default: '' },
  remarks:  { type: String, default: '' },
  by:       { type: String, default: '' },
}, { timestamps: true });
export const PpeStockTxn = mongoose.model('PpeStockTxn', PpeStockTxnSchema);
