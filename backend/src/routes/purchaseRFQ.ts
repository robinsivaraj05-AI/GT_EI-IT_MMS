import { Router } from 'express';
import PurchaseRFQ from '../models/PurchaseRFQ';
import MaterialRequest from '../models/MaterialRequest';
import SparePart from '../models/SparePart';

const router = Router();

router.get('/', async (req, res) => {
  try {
    const list = await PurchaseRFQ.find().lean().sort({ createdAt: -1 });
    res.json(list.map((r: any) => ({ ...r, id: r._id.toString() })));
  } catch (err) {
    res.status(500).json({ message: 'Server error', error: err });
  }
});

router.post('/', async (req, res) => {
  try {
    const doc = new PurchaseRFQ(req.body);
    await doc.save();
    const obj = doc.toObject() as any;
    res.status(201).json({ ...obj, id: obj._id.toString() });
  } catch (err: any) {
    res.status(400).json({ message: err.message });
  }
});

router.put('/:id', async (req, res) => {
  try {
    const doc = await PurchaseRFQ.findByIdAndUpdate(req.params.id, req.body, { new: true, runValidators: true });
    if (!doc) return res.status(404).json({ message: 'RFQ not found' });
    const obj = doc.toObject() as any;
    res.json({ ...obj, id: obj._id.toString() });
  } catch (err: any) {
    res.status(400).json({ message: err.message });
  }
});

router.delete('/:id', async (req, res) => {
  try {
    const doc = await PurchaseRFQ.findByIdAndDelete(req.params.id);
    if (!doc) return res.status(404).json({ message: 'RFQ not found' });
    // Material requests it was generated from become available for a new RFQ again
    const u = (req as any).user || {};
    await MaterialRequest.updateMany({ rfqId: String(doc._id) }, {
      $set: { rfqId: '', rfqNo: '' }, $unset: { rfqAt: 1 },
      $push: { history: { action: 'RFQ deleted', by: u.name ? `${u.name} (${u.email})` : 'Unknown', at: new Date(), comment: String((doc as any).rfqNo || '') } },
    });
    // Spares it was raised for show "to re-order" again
    await SparePart.updateMany({ rfqId: String(doc._id) }, { $set: { rfqId: '', rfqNo: '' }, $unset: { rfqAt: 1 } });
    res.json({ message: 'Deleted' });
  } catch (err) {
    res.status(500).json({ message: 'Server error', error: err });
  }
});

export default router;
