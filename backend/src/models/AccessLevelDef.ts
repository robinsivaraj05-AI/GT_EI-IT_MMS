import mongoose, { Schema } from 'mongoose';

// One document: the access levels edited in User Logins → Access level (see config/accessLevels.ts)
const AccessLevelDefSchema = new Schema({
  key:       { type: String, default: 'levels', unique: true },
  levels:    { type: Schema.Types.Mixed, default: {} },
  updatedBy: { type: String, default: '' },
}, { timestamps: true, minimize: false });

export default mongoose.model('AccessLevelDef', AccessLevelDefSchema);
