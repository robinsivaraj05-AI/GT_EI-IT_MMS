import mongoose, { Schema } from 'mongoose';

// Material sent out for service / repair (motor rewinding, VFD repair, calibration, overhaul…).
// One record per dispatch: request → gate pass approval → gate pass issued → sent → at vendor (quotation,
// repair approved) → received back (inspected) → closed. Not-repairable / cancelled end it early.
export const SERVICE_STATUS = ['draft', 'pending_approval', 'approved', 'sent', 'at_vendor', 'partially_received', 'received', 'closed', 'not_repairable', 'cancelled'] as const;
export const SERVICE_PURPOSES = ['Repair', 'Rewinding', 'Calibration', 'Overhaul', 'Testing', 'Warranty claim', 'Modification', 'Other'] as const;

const ItemSchema = new Schema({
  description: { type: String, required: true },
  make:        { type: String, default: '' },      // make / model
  serialNo:    { type: String, default: '' },
  assetTag:    { type: String, default: '' },      // asset / equipment tag where it was removed
  qty:         { type: Number, default: 1, min: 0 },
  unit:        { type: String, default: 'No' },
  fault:       { type: String, default: '' },      // problem / work required
  estValue:    { type: Number, default: 0 },       // approx. value (for the gate pass / insurance)
  receivedQty: { type: Number, default: 0 },
  returnCondition: { type: String, default: '' }, // repaired OK / not OK / not repairable / replaced
});

const EventSchema = new Schema({ at: { type: Date, default: Date.now }, by: String, action: String, note: String }, { _id: false });
const FollowSchema = new Schema({ at: { type: Date, default: Date.now }, by: String, note: String, nextDate: String }, { _id: true });
const ReceiptSchema = new Schema({ at: Date, by: String, dcNo: String, items: [{ idx: Number, qty: Number, condition: String }], inspection: String, note: String }, { _id: false });

const SignSchema = new Schema({
  name: { type: String, default: '' }, byLine: { type: String, default: '' }, at: { type: Date }, image: { type: String, default: '' },
}, { _id: false });

const ServiceOrderSchema = new Schema({
  srNo:        { type: String, required: true, unique: true },      // SRV-2026-0001
  status:      { type: String, enum: SERVICE_STATUS, default: 'draft' },
  purpose:     { type: String, default: 'Repair' },
  priority:    { type: String, enum: ['Normal', 'Urgent'], default: 'Normal' },
  returnable:  { type: Boolean, default: true },                    // returnable / non-returnable gate pass
  vendor:      { type: String, required: true },
  vendorContact: { type: String, default: '' },
  vendorPhone: { type: String, default: '' },
  vendorAddress: { type: String, default: '' },
  section:     { type: String, default: '' },                       // area / plant section
  requestedBy: { type: String, default: '' },
  reason:      { type: String, default: '' },                       // why it is sent / fault summary
  items:       { type: [ItemSchema], default: [] },
  expectedReturn: { type: String, default: '' },                    // yyyy-mm-dd
  // gate pass
  gatePassNo:  { type: String, default: '' },                       // GP-2026-0001, given on approval
  approvedBy:  { type: String, default: '' }, approvedAt: { type: Date },
  // who raised it (login) and the e-signatures put on each step — printed on the gate pass, whoever prints it
  requestedById: { type: String, default: '' },
  preparedSign: { type: SignSchema, default: undefined },          // requester, when sent for approval
  approvedSign: { type: SignSchema, default: undefined },          // Manager / Deputy, when approved
  selfApproved: { type: Boolean, default: false },                 // raised and approved by the same person
  // leaving the gate
  sentAt:      { type: Date }, vehicleNo: { type: String, default: '' }, carrier: { type: String, default: '' }, securityName: { type: String, default: '' },
  // at the vendor
  quoteAmount: { type: Number, default: 0 }, quoteRef: { type: String, default: '' }, quoteAt: { type: Date },
  poNumber:    { type: String, default: '' }, repairApprovedAt: { type: Date },
  // back
  receipts:    { type: [ReceiptSchema], default: [] },
  receivedAt:  { type: Date },
  finalCost:   { type: Number, default: 0 },
  warrantyMonths: { type: Number, default: 0 },
  closedAt:    { type: Date },
  followUps:   { type: [FollowSchema], default: [] },
  nextFollowUp: { type: String, default: '' },                      // yyyy-mm-dd
  history:     { type: [EventSchema], default: [] },
  createdBy:   { type: String, default: '' },
}, { timestamps: true });

export default mongoose.model('ServiceOrder', ServiceOrderSchema);
