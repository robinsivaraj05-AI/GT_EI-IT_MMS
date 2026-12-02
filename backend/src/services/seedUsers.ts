import crypto from 'crypto';
import User from '../models/User';

// Logins created / removed when the server starts.
//
// Super admin: one login with full access (role "manager" = everything the Manager and Deputy Manager can do).
// Its first password comes from SUPERADMIN_PASSWORD in the server environment (Render → Environment) — never from
// the code, because the repository is public. Without it, a random one-time password is written once to the
// server log. Either way the app asks to change it after the first sign-in. An existing account is never touched.
//
// The old built-in demo logins (manager@ / deputy@ / shift@ / guest@mms.com) are no longer created. They are
// removed permanently once, right after the super admin has been created.
export const SUPER_ADMIN = { email: 'superadmineimms@glasstechnology', name: 'Super Admin', role: 'manager', employeeId: 'SA-000', department: 'Electrical & Instrumentation, IT' } as const;
export const REMOVED_DEFAULT_LOGINS = ['manager@mms.com', 'deputy@mms.com', 'shift@mms.com', 'guest@mms.com'];

export async function seedUsers() {
  try {
    const existing: any = await User.findOne({ email: SUPER_ADMIN.email });
    if (existing) {
      if (!existing.isSuperAdmin) { existing.isSuperAdmin = true; await existing.save(); }   // logins created before the flag existed
      return;
    }
    const fromEnv = (process.env.SUPERADMIN_PASSWORD || '').trim();
    const password = fromEnv.length >= 8 ? fromEnv : crypto.randomBytes(12).toString('base64url');
    const sameId = await User.exists({ employeeId: SUPER_ADMIN.employeeId });
    await User.create({ ...SUPER_ADMIN, employeeId: sameId ? `SA-${Date.now()}` : SUPER_ADMIN.employeeId, password, mustChangePassword: true, isSuperAdmin: true });
    console.log(`👤 Created super admin login ${SUPER_ADMIN.email}`
      + (fromEnv.length >= 8 ? ' with the password from SUPERADMIN_PASSWORD' : ` — one-time password: ${password} (set SUPERADMIN_PASSWORD to choose it; change it after the first sign-in)`));
    // The super admin exists now → remove the old demo logins permanently (only this once)
    for (const email of REMOVED_DEFAULT_LOGINS) {
      const u: any = await User.findOne({ email });
      if (!u) continue;
      await User.findByIdAndDelete(String(u._id));
      console.log(`🗑️  Removed default login ${email} (${u.name}, ${u.role})`);
    }
  } catch (err: any) {
    console.error('❌ Could not set up the super admin login:', err.message);
  }
}
