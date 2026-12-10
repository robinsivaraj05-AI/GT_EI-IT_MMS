import { Router, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import User from '../models/User';
import { jwtSecret } from '../middleware/auth';
import { logActivity } from '../middleware/activityLog';

// /api/signature — e-Signature. Each login keeps its OWN signature (on its user record); PDFs are signed in the
// browser and never uploaded. The signature image is only sent after the login password is entered again
// (POST /unlock), which returns a short-lived signature token needed to change or remove it.
const router = Router();

const SIG_MAX = 300 * 1024;            // characters of the data URL (~220 KB image)
const UNLOCK_MINUTES = 15;
const ROLE_LABEL: Record<string, string> = { manager: 'Manager', deputy_manager: 'Deputy Manager', shift_engineer: 'Engineer', guest: 'User' };
const defaultByLine = (role: string) => `By E&I - ${ROLE_LABEL[role] || 'Engineer'}`;
const cleanByLine = (v: unknown) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 80);

// wrong passwords: 5 per login per 15 minutes
const fails = new Map<string, { n: number; until: number }>();
const blocked = (id: string) => { const f = fails.get(id); if (f && f.until < Date.now()) { fails.delete(id); return false; } return !!f && f.n >= 5; };
const failed = (id: string) => { const f = fails.get(id); fails.set(id, { n: (f && f.until > Date.now() ? f.n : 0) + 1, until: Date.now() + 15 * 60_000 }); };

const me = async (req: Request) => User.findById((req as any).user.id) as any;
const who = (u: any) => ({ userId: String(u._id), role: u.role, userName: `${u.name} (${u.email})`, module: 'e-Signature' });
const status = (u: any) => ({ name: u.name || u.email, hasSignature: !!u.signature, updatedAt: u.signatureAt || null, byLine: u.signatureBy || defaultByLine(u.role), defaultByLine: defaultByLine(u.role) });

// the signature token proves the password was entered in the last 15 minutes, for this login only
const unlocked = (req: Request, u: any) => {
  try { const p: any = jwt.verify(String(req.headers['x-signature-token'] || ''), jwtSecret()); return p?.purpose === 'signature' && p.id === String(u._id) && (Number(p.v) || 0) === (u.tokenVersion || 0); }
  catch { return false; }
};

// For other modules: the caller's saved signature, only when the request carries a valid signature token
// (password entered in the last 15 minutes). Used to sign an approval step on a record (e.g. a gate pass).
export async function signatureOf(req: Request): Promise<{ name: string; byLine: string; image: string } | null> {
  const u: any = await User.findById((req as any).user?.id).catch(() => null);
  if (!u || !u.signature || !unlocked(req, u)) return null;
  return { name: u.name || u.email, byLine: u.signatureBy || defaultByLine(u.role), image: u.signature };
}

router.get('/', async (req: Request, res: Response) => {      // no image here — only whether one is saved
  const u = await me(req); if (!u) return res.status(401).json({ message: 'Account not found' });
  res.json(status(u));
});

router.post('/unlock', async (req: Request, res: Response) => {
  const u = await me(req); if (!u) return res.status(401).json({ message: 'Account not found' });
  const id = String(u._id);
  if (blocked(id)) return res.status(423).json({ message: 'Too many wrong passwords. e-Signature is locked for 15 minutes.' });
  const password = String(req.body?.password || '');
  if (!password || !(await u.comparePassword(password))) {
    failed(id);
    logActivity({ ...who(u), action: 'e-Signature unlock failed (wrong password)', path: '/api/signature/unlock', method: 'POST' });
    return res.status(400).json({ message: 'Wrong password' });   // not 401: the app logs out on 401
  }
  fails.delete(id);
  const token = jwt.sign({ id, purpose: 'signature', v: u.tokenVersion || 0 }, jwtSecret(), { expiresIn: `${UNLOCK_MINUTES}m` });
  res.json({ ...status(u), signature: u.signature || '', token, expiresInSec: UNLOCK_MINUTES * 60 });
});

router.put('/', async (req: Request, res: Response) => {
  const u = await me(req); if (!u) return res.status(401).json({ message: 'Account not found' });
  if (!unlocked(req, u)) return res.status(403).json({ message: 'e-Signature is locked — enter your password again' });
  const b = req.body || {};
  if (b.signature !== undefined) {
    const sig = String(b.signature || '');
    if (!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(sig)) return res.status(400).json({ message: 'The signature must be a PNG image' });
    if (sig.length > SIG_MAX) return res.status(400).json({ message: 'The signature image is too large — draw it again or use a smaller image' });
    u.signature = sig; u.signatureAt = new Date();
  }
  if (b.byLine !== undefined) u.signatureBy = cleanByLine(b.byLine);
  await u.save();
  logActivity({ ...who(u), action: b.signature !== undefined ? 'Signature saved' : 'Signature "By" line changed', path: '/api/signature', method: 'PUT' });
  res.json({ ...status(u), signature: u.signature || '' });
});

router.delete('/', async (req: Request, res: Response) => {
  const u = await me(req); if (!u) return res.status(401).json({ message: 'Account not found' });
  if (!unlocked(req, u)) return res.status(403).json({ message: 'e-Signature is locked — enter your password again' });
  u.signature = ''; u.signatureAt = undefined; await u.save();
  logActivity({ ...who(u), action: 'Signature removed', path: '/api/signature', method: 'DELETE' });
  res.json({ ...status(u), signature: '' });
});

// Record that a document was signed (only its name and pages — the file stays on the user's computer)
router.post('/used', async (req: Request, res: Response) => {
  const u = await me(req); if (!u) return res.status(401).json({ message: 'Account not found' });
  if (!unlocked(req, u)) return res.status(403).json({ message: 'e-Signature is locked — enter your password again' });
  const file = String(req.body?.fileName || 'document.pdf').slice(0, 160), pages = String(req.body?.pages || '').slice(0, 80);
  logActivity({ ...who(u), action: 'Document signed', item: `${file}${pages ? ` — page ${pages}` : ''}`, path: '/api/signature/used', method: 'POST' });
  res.json({ ok: true });
});

export default router;
