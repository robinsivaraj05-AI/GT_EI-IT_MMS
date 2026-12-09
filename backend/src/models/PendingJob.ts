import mongoose, { Schema } from 'mongoose';

const PendingJobSchema = new Schema({
  jobId:       { type: String, default: '' },
  asset:       { type: String, default: '' },
  description: { type: String, default: '' },
  priority:    { type: String, enum: ['Low', 'Medium', 'High', 'Critical'], default: 'Medium' },
  assignedTo:  { type: String, default: '' },
  createdDate: { type: String, default: '' },
  dueDate:     { type: String, default: '' },
  status:      { type: String, enum: ['Open', 'Ongoing', 'In Progress', 'On Hold', 'Completed', 'Cancelled', 'Partially Done', 'Follow Up'], default: 'Open' },
  remarks:       { type: String, default: '' },
  completedBy:   { type: String, default: '' },
  completedDate: { type: String, default: '' },
  // last shift handover that moved this job to a new In-Charge
  takenOverFrom: { type: String, default: '' },
  takenOverAt:   { type: Date },
  handoverNo:    { type: String, default: '' },
}, { timestamps: true });

export default mongoose.model('PendingJob', PendingJobSchema);
