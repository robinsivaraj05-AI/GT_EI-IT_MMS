import mongoose, { Schema, Document } from 'mongoose';

export interface ISparePart extends Document {
  spareCode: string;
  itemName: string;
  category: string;
  area: string;
  storeName: 'Main Store' | 'E&I Store' | 'IT Store' | 'Consumable Store' | 'Other Stores' | 'Main Store - OEM Spare' | 'Electrical Store - OEM Spare';
  unit: string;
  openingStock: number;
  receivedQty: number;
  issuedQty: number;
  currentStock: number;
  unitPrice: number;
  totalValue: number;
  poNumber: string;
  supplier: string;
  location: string;
  discipline?: string;
  minStock: number;
  criticalLevel: number;
  isCritical: boolean;
  remarks: string;
  receipts?: Array<{ qty: number; date: string; poNumber: string; supplier: string; unitPrice: number; rfqNo: string; remarks: string; stockBefore: number; stockAfter: number; by: string; at: Date }>;
  rfqId?: string; rfqNo?: string; rfqAt?: Date;
  oldCodes?: string[];
}

// Stock received against a purchase (same spare code): adds to the stock, kept as history
const ReceiptSchema = new Schema({
  qty:         { type: Number, default: 0 },
  date:        { type: String, default: '' },     // YYYY-MM-DD
  poNumber:    { type: String, default: '' },
  supplier:    { type: String, default: '' },
  unitPrice:   { type: Number, default: 0 },
  rfqNo:       { type: String, default: '' },
  remarks:     { type: String, default: '' },
  stockBefore: { type: Number, default: 0 },
  stockAfter:  { type: Number, default: 0 },
  by:          { type: String, default: '' },
  at:          { type: Date, default: Date.now },
}, { _id: false });

const SparePartSchema = new Schema<ISparePart>({
  spareCode:     { type: String, required: true, unique: true, trim: true },
  itemName:      { type: String, required: true, trim: true },
  category:      { type: String, default: 'General', trim: true },
  area:          { type: String, default: '', trim: true },
  storeName:     { type: String, enum: ['Main Store', 'E&I Store', 'IT Store', 'Consumable Store', 'Other Stores', 'Main Store - OEM Spare', 'Electrical Store - OEM Spare'], default: 'Main Store' },
  unit:          { type: String, default: 'Nos' },
  openingStock:  { type: Number, default: 0 },
  receivedQty:   { type: Number, default: 0 },
  issuedQty:     { type: Number, default: 0 },
  currentStock:  { type: Number, default: 0 },
  unitPrice:     { type: Number, default: 0 },
  totalValue:    { type: Number, default: 0 },
  poNumber:      { type: String, default: '' },
  supplier:      { type: String, default: '' },
  location:      { type: String, default: '' },
  discipline:    { type: String, default: '' },          // ELE / INST — part of the spare code GT-ELE-CAB-00001
  minStock:      { type: Number, default: 0 },
  criticalLevel: { type: Number, default: 0 },
  isCritical:    { type: Boolean, default: false },
  remarks:       { type: String, default: '' },
  receipts:      { type: [ReceiptSchema], default: [] },
  // RFQ raised for re-ordering (minimum stock reached); cleared when stock is received above the minimum
  rfqId:         { type: String, default: '' },
  rfqNo:         { type: String, default: '' },
  rfqAt:         { type: Date },
  oldCodes:      { type: [String], default: [] },   // earlier spare codes (before conversion to the GT standard) — still searchable
}, { timestamps: true });

SparePartSchema.index({ spareCode: 1 });
SparePartSchema.index({ storeName: 1 });
SparePartSchema.index({ category: 1 });

export default mongoose.model<ISparePart>('SparePart', SparePartSchema);
