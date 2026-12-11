import mongoose, { Schema, Document } from 'mongoose';
import bcrypt from 'bcryptjs';

export interface IUser extends Document {
  name: string;
  email: string;
  password: string;
  role: 'manager' | 'deputy_manager' | 'shift_engineer' | 'guest';
  department: string;
  employeeId: string;
  shift?: string;
  phone?: string;
  avatar?: string;
  isActive: boolean;
  mustChangePassword: boolean;
  lastLoginAt?: Date;
  holdReason?: string;
  sessionsValidAfter?: Date;
  tokenVersion?: number;
  isSuperAdmin?: boolean;
  accessLevel?: string;
  signature?: string;
  signatureAt?: Date;
  signatureBy?: string;
  access?: { module: string; level: number; until?: Date | null; note?: string; by?: string; at?: Date }[];
  accessLog?: { at: Date; by: string; module: string; from: string; to: string; until?: Date | null; note?: string }[];
  comparePassword(candidate: string): Promise<boolean>;
}

const UserSchema = new Schema<IUser>({
  name: { type: String, required: true, trim: true },
  email: { type: String, required: true, unique: true, lowercase: true },
  password: { type: String, required: true, minlength: 6 },
  role: { type: String, enum: ['manager', 'deputy_manager', 'shift_engineer', 'guest'], default: 'guest' },
  department: { type: String, default: 'Electrical & Instrumentation' },
  employeeId: { type: String, required: true, unique: true },
  shift: String,
  phone: String,
  avatar: String,
  isActive: { type: Boolean, default: true },
  // Set on accounts created with an initial password; cleared when the user changes it
  mustChangePassword: { type: Boolean, default: false },
  lastLoginAt: { type: Date },
  holdReason: { type: String, default: '' },            // why the login is on hold
  sessionsValidAfter: { type: Date },                   // when the sessions were last ended (password reset / hold)
  tokenVersion: { type: Number, default: 0 },           // +1 on password reset / hold → older login tokens stop working
  // Super Admin: controls the module access of every login (see config/modules.ts)
  isSuperAdmin: { type: Boolean, default: false },
  // Access level the login follows (User Logins → Access level): deputy | asst_mgr | engineer | team | guest | user; '' = the column of its role
  accessLevel: { type: String, default: '' },
  // e-Signature: the login's own signature image (transparent PNG, data URL) used to sign PDFs in the browser
  signature: { type: String, default: '' },
  signatureAt: { type: Date },
  signatureBy: { type: String, default: '' },   // line under the signature, e.g. "By E&I - Deputy Manager"
  // Per-login module access set by the Super Admin; overrides the role default for that module (optional end date)
  access: { type: [{ module: String, level: Number, until: Date, note: String, by: String, at: Date, _id: false }], default: [] },
  accessLog: { type: [{ at: Date, by: String, module: String, from: String, to: String, until: Date, note: String, _id: false }], default: [] },
}, { timestamps: true });

// Mongoose 9 no longer passes `next` to pre hooks — an async hook just resolves.
UserSchema.pre('save', async function () {
  if (!this.isModified('password')) return;
  this.password = await bcrypt.hash(this.password, 12);
});

UserSchema.methods.comparePassword = async function (candidate: string) {
  return bcrypt.compare(candidate, this.password);
};

export default mongoose.model<IUser>('User', UserSchema);
