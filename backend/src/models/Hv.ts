import mongoose, { Schema } from 'mongoose';

// HV (11 kV) load card: switching-station layout (incomers, buses, couplers, outgoing feeders) + periodic readings
export const HvConfig: mongoose.Model<any> = mongoose.model<any>('HvConfig', new Schema({
  key:       { type: String, required: true, unique: true },   // 'main'
  data:      { type: Schema.Types.Mixed, default: null },
  updatedBy: { type: String, default: '' },
}, { timestamps: true }));

// One reading round: every incomer / feeder value at a date & time
export const HvReading: mongoose.Model<any> = mongoose.model<any>('HvReading', new Schema({
  at:        { type: Date, required: true },
  shift:     { type: String, default: '' },
  takenBy:   { type: String, default: '' },
  busKv:     { type: Schema.Types.Mixed, default: {} },         // { B1: 11.1, … }
  incomers:  { type: Schema.Types.Mixed, default: {} },         // { I1: { a, kw, pf, kwh } }
  feeders:   { type: Schema.Types.Mixed, default: {} },         // { K01: { a, kw, pf, kwh } }
  couplers:  { type: Schema.Types.Mixed, default: {} },         // { K06: 'Open' | 'Closed' }
  remarks:   { type: String, default: '' },
  recordedBy:   { type: String, default: '' },
  recordedById: { type: String, default: '' },
}, { timestamps: true }));

// LV (415 V) load card readings — one reading round for one LV panel
export const LvReading: mongoose.Model<any> = mongoose.model<any>('LvReading', new Schema({
  panel:     { type: String, required: true, index: true },     // 'LV1'
  at:        { type: Date, required: true },
  shift:     { type: String, default: '' },
  takenBy:   { type: String, default: '' },
  volts:     { type: Number },                                   // bus voltage (V)
  incomers:  { type: Schema.Types.Mixed, default: {} },
  feeders:   { type: Schema.Types.Mixed, default: {} },
  couplers:  { type: Schema.Types.Mixed, default: {} },
  remarks:   { type: String, default: '' },
  recordedBy:   { type: String, default: '' },
  recordedById: { type: String, default: '' },
}, { timestamps: true }));
