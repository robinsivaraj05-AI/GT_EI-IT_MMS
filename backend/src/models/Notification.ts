import mongoose, { Schema } from 'mongoose';

// A notification to one login: a job / task / follow-up assigned to them, a gate pass to approve,
// or a message from the Manager / Deputy. The person reads it and acknowledges it (optionally with a reply);
// the Manager / Deputy see on the team board who has read and acknowledged what, and when.
const NotificationSchema = new Schema({
  toUserId:   { type: String, default: '', index: true },   // login id ('' = no login found for that name)
  toName:     { type: String, default: '' },
  toEmpId:    { type: String, default: '' },
  kind:       { type: String, enum: ['job', 'task', 'followup', 'approval', 'handover', 'message', 'info'], default: 'message' },
  title:      { type: String, required: true },
  body:       { type: String, default: '' },
  link:       { type: String, default: '' },                 // app page to open, e.g. /job-tracker
  refType:    { type: String, default: '' },                 // pending-job / task / followup / service-order
  refId:      { type: String, default: '' },
  priority:   { type: String, enum: ['Normal', 'High', 'Urgent'], default: 'Normal' },
  dueDate:    { type: String, default: '' },                 // YYYY-MM-DD of the job / task, if any
  requireAck: { type: Boolean, default: true },
  fromUserId: { type: String, default: '' },
  fromName:   { type: String, default: '' },
  batchId:    { type: String, default: '' },                 // one message sent to several people
  sentAt:     { type: Date, default: Date.now },             // (re)sent — reassignments and reminders move it up
  readAt:     { type: Date },
  ackAt:      { type: Date },
  ackNote:    { type: String, default: '' },
  closedAt:   { type: Date },                                // the job / task was finished or reassigned — no ack needed any more
  closedNote: { type: String, default: '' },
  remindCount: { type: Number, default: 0 },
  remindedAt: { type: Date },
}, { timestamps: true });
NotificationSchema.index({ refType: 1, refId: 1 });

export default mongoose.model('Notification', NotificationSchema);
