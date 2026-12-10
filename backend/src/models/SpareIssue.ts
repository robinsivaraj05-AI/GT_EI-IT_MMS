import mongoose, { Schema } from 'mongoose';

// Spare issue slip — one record each time a spare (full or partial quantity) is taken from the store.
// It is the spare consumption record; unused quantity can be returned to stock.
const ReturnSchema = new Schema({
  qty:     { type: Number, default: 0 },
  date:    { type: String, default: '' },
  by:      { type: String, default: '' },
  remarks: { type: String, default: '' },
  at:      { type: Date, default: Date.now },
}, { _id: false });

const SpareIssueSchema = new Schema({
  slipNo:        { type: String, default: '' },          // SI-2026-001
  spareId:       { type: String, required: true },
  spareCode:     { type: String, default: '' },          // snapshot, kept even if the spare is deleted later
  itemName:      { type: String, default: '' },
  category:      { type: String, default: '' },
  storeName:     { type: String, default: '' },
  unit:          { type: String, default: 'Nos' },
  unitPrice:     { type: Number, default: 0 },
  quantity:      { type: Number, required: true, min: 0 },
  returnedQty:   { type: Number, default: 0 },
  issueDate:     { type: String, default: '' },          // YYYY-MM-DD
  issuedToName:  { type: String, default: '' },          // employee who takes the spare
  issuedToEmpId: { type: String, default: '' },
  area:          { type: String, default: '' },          // plant area where it is used
  equipment:     { type: String, default: '' },          // machine / panel / equipment
  purpose:       { type: String, default: '' },          // breakdown / PM / project / replacement…
  jobRef:        { type: String, default: '' },          // job no. / work order
  remarks:       { type: String, default: '' },
  stockBefore:   { type: Number, default: 0 },
  stockAfter:    { type: Number, default: 0 },
  // An engineer's slip waits for the Manager / Deputy ('Pending approval'); stock moves only when it is approved.
  status:        { type: String, enum: ['Pending approval', 'Issued', 'Partly returned', 'Returned', 'Cancelled', 'Rejected'], default: 'Issued' },
  approvedBy:    { type: String, default: '' },
  approvedAt:    { type: Date },
  rejectedBy:    { type: String, default: '' },
  rejectReason:  { type: String, default: '' },
  rejectedAt:    { type: Date },
  requested:     { type: Boolean, default: false },   // raised as a request (engineer) — tracked on Spare Requests
  cancelledAt:   { type: Date },
  issuedBy:      { type: String, default: '' },          // login that made the slip
  issuedById:    { type: String, default: '' },
  returns:       { type: [ReturnSchema], default: [] },
  cancelledBy:   { type: String, default: '' },
  cancelReason:  { type: String, default: '' },
}, { timestamps: true });

export default mongoose.model('SpareIssue', SpareIssueSchema);
