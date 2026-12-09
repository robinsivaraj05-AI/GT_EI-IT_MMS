import { Router } from 'express';
import PendingJob from '../models/PendingJob';
import { notifyAssignment, closeFor } from '../services/notify';

// tell the In-Charge (Doing / Completed By) when a job is given to them; close it when the job is finished
const DONE = ['Completed', 'Cancelled'];
const tellJob = (req: any, j: any) => notifyAssignment({ req, refType: 'pending-job', refId: String(j._id), kind: 'job', toName: j.completedBy,
  title: `Job ${j.jobId || ''} assigned to you${j.asset ? ` — ${j.asset}` : ''}`.replace('Job  ', 'Job '), body: j.description || '', link: '/job-tracker',
  priority: j.priority === 'Critical' ? 'Urgent' : j.priority === 'High' ? 'High' : 'Normal', dueDate: j.dueDate || '' });

const router = Router();

router.get('/', async (_req, res) => {
  try {
    const list = await PendingJob.find().lean().sort({ createdAt: -1 });
    res.json(list.map((r: any) => ({ ...r, id: r._id.toString() })));
  } catch (err) { res.status(500).json({ message: 'Server error', error: err }); }
});

router.post('/', async (req, res) => {
  try {
    const doc = new PendingJob(req.body);
    await doc.save();
    const obj = doc.toObject() as any;
    if (obj.completedBy && !DONE.includes(obj.status)) await tellJob(req, obj);
    res.status(201).json({ ...obj, id: obj._id.toString() });
  } catch (err: any) { res.status(400).json({ message: err.message }); }
});

router.put('/:id', async (req, res) => {
  try {
    const before: any = await PendingJob.findById(req.params.id).lean().catch(() => null);
    const doc = await PendingJob.findByIdAndUpdate(req.params.id, req.body, { new: true, runValidators: true });
    if (!doc) return res.status(404).json({ message: 'Not found' });
    const obj = doc.toObject() as any;
    if (DONE.includes(obj.status)) { if (!DONE.includes(before?.status)) await closeFor('pending-job', String(obj._id), `Job ${obj.status.toLowerCase()}`); }
    else if (obj.completedBy && obj.completedBy !== before?.completedBy) await tellJob(req, obj);
    res.json({ ...obj, id: obj._id.toString() });
  } catch (err: any) { res.status(400).json({ message: err.message }); }
});

router.delete('/:id', async (req, res) => {
  try {
    const doc = await PendingJob.findByIdAndDelete(req.params.id);
    if (!doc) return res.status(404).json({ message: 'Not found' });
    res.json({ message: 'Deleted' });
  } catch (err) { res.status(500).json({ message: 'Server error', error: err }); }
});

export default router;
