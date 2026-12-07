import { Router, Request, Response } from 'express';
import User from '../models/User';
import { logActivity } from '../middleware/activityLog';

// /api/signature — e-Signature (any login except guests: the /api chain makes guests read-only)
const router = Router();

// ── e-Signature: each login keeps its own signature image (PDFs are signed in the browser, never uploaded) ──
const SIG_MAX = 300 * 1024;   // characters of the data URL (~220 KB image)
router.get('/', async (req: Request, res: Response) => {
  const u: any = await User.findById((req as any).user.id);
  if (!u) return res.status(401).json({ message: 'Account not found' });
  res.json({ signature: u.signature || '', updatedAt: u.signatureAt || null });
});
router.put('/', async (req: Request, res: Response) => {
  const sig = String(req.body?.signature || '');
  if (!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(sig)) return res.status(400).json({ message: 'The signature must be a PNG image' });
  if (sig.length > SIG_MAX) return res.status(400).json({ message: 'The signature image is too large — draw it again or use a smaller image' });
  const u: any = await User.findById((req as any).user.id);
  if (!u) return res.status(401).json({ message: 'Account not found' });
  u.signature = sig; u.signatureAt = new Date(); await u.save();
  logActivity({ userId: String(u._id), role: u.role, userName: `${u.name} (${u.email})`, module: 'e-Signature', action: 'Signature saved', path: '/api/signature', method: 'PUT' });
  res.json({ signature: u.signature, updatedAt: u.signatureAt });
});
router.delete('/', async (req: Request, res: Response) => {
  const u: any = await User.findById((req as any).user.id);
  if (!u) return res.status(401).json({ message: 'Account not found' });
  u.signature = ''; u.signatureAt = undefined; await u.save();
  logActivity({ userId: String(u._id), role: u.role, userName: `${u.name} (${u.email})`, module: 'e-Signature', action: 'Signature removed', path: '/api/signature', method: 'DELETE' });
  res.json({ signature: '', updatedAt: null });
});
// Record that a document was signed (only its name and pages — the file stays on the user's computer)
router.post('/used', async (req: Request, res: Response) => {
  const u: any = await User.findById((req as any).user.id);
  if (!u) return res.status(401).json({ message: 'Account not found' });
  const file = String(req.body?.fileName || 'document.pdf').slice(0, 160), pages = String(req.body?.pages || '').slice(0, 80);
  logActivity({ userId: String(u._id), role: u.role, userName: `${u.name} (${u.email})`, module: 'e-Signature', action: 'Document signed', item: `${file}${pages ? ` — page ${pages}` : ''}`, path: '/api/signature/used', method: 'POST' });
  res.json({ ok: true });
});

export default router;
