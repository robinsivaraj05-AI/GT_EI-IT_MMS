import mongoose, { Schema } from 'mongoose';

// Shift handover: the outgoing engineer lists the open jobs (with a note each) and the plant / safety status;
// the incoming engineer reads it, ticks the jobs they take over and accepts. Taken-over jobs move to the
// incoming engineer as In-Charge. The incoming engineer can also return it with a query.
const HandoverJobSchema = new Schema({
  refId:        { type: String, default: '' },      // PendingJob _id
  jobId:        { type: String, default: '' },
  asset:        { type: String, default: '' },
  description:  { type: String, default: '' },
  priority:     { type: String, default: 'Medium' },
  status:       { type: String, default: '' },      // job status at handover
  inCharge:     { type: String, default: '' },      // In-Charge at handover
  note:         { type: String, default: '' },      // outgoing engineer's remark: where it stands, what is next
  takeOver:     { type: Boolean, default: false },  // incoming engineer's decision on accepting
  incomingNote: { type: String, default: '' },
}, { _id: false });

const ShiftHandoverSchema = new Schema({
  handoverNo:  { type: String, index: true },
  date:        { type: String, default: '' },        // yyyy-mm-dd of the outgoing shift
  shift:       { type: String, enum: ['A', 'B', 'C', 'G'], default: 'A' },
  fromUserId:  { type: String, default: '', index: true },
  fromName:    { type: String, default: '' },
  toUserId:    { type: String, default: '', index: true },
  toName:      { type: String, default: '' },
  toEmpId:     { type: String, default: '' },
  plantStatus: { type: String, default: '' },        // running / stopped equipment, power, breakdowns
  safety:      { type: String, default: '' },        // isolations / LOTO / permits still open
  notes:       { type: String, default: '' },
  jobs:        { type: [HandoverJobSchema], default: [] },
  status:      { type: String, enum: ['pending', 'accepted', 'returned', 'cancelled'], default: 'pending' },
  sentAt:      { type: Date },
  acceptedAt:  { type: Date },
  acceptNote:  { type: String, default: '' },
  returnedAt:  { type: Date },
  returnNote:  { type: String, default: '' },
  history:     { type: [{ at: Date, by: String, action: String, note: String }], default: [] },
}, { timestamps: true });

export default mongoose.model('ShiftHandover', ShiftHandoverSchema);
