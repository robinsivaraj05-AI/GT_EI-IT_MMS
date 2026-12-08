import mongoose, { Schema } from 'mongoose';

// E&I yearly budget: one document per year.
// Lines are Fixed (contracts, licences… — same every month), Variable (spares, repairs… — move with work load)
// or Project (one-off / CAPEX). Each line has a 12-month plan (phasing) and the monthly actual spend.
export const BUDGET_TYPES = ['fixed', 'variable', 'project'] as const;
export const BUDGET_STATUS = ['draft', 'submitted', 'approved', 'closed'] as const;

const months = { type: [Number], default: () => Array(12).fill(0) };

const BudgetLineSchema = new Schema({
  type:        { type: String, enum: BUDGET_TYPES, required: true },
  category:    { type: String, default: '' },
  description: { type: String, default: '' },
  costCenter:  { type: String, default: '' },     // area / plant section
  owner:       { type: String, default: '' },
  nature:      { type: String, enum: ['OPEX', 'CAPEX'], default: 'OPEX' },
  basis:       { type: String, default: '' },     // (old) how the amount was worked out — now written in Remarks
  poNumber:    { type: String, default: '' },     // purchase order for this line (Purchase POs or typed)
  projectRef:  { type: String, default: '' },     // Projects module number, for project lines
  planned:     months,                            // budget per month (Jan..Dec)
  actual:      months,                            // actual spend per month
  priorActual: { type: Number, default: 0 },      // last year's actual for this line (set when the year is created from the previous one)
  remarks:     { type: String, default: '' },
  payFreq:     { type: String, enum: ['monthly', 'quarterly', 'half-yearly', 'yearly'], default: 'monthly' },  // how often it is paid
  payStart:    { type: Number, default: 0, min: 0, max: 11 },   // first payment month (0 = Jan)
});

const BudgetSchema = new Schema({
  year:           { type: Number, required: true, unique: true },
  status:         { type: String, enum: BUDGET_STATUS, default: 'draft' },
  currency:       { type: String, default: 'AED' },
  inflationPct:   { type: Number, default: 3 },    // assumed price increase used for the plan
  contingencyPct: { type: Number, default: 5 },    // management reserve on top of the lines
  amberPct:       { type: Number, default: 5 },    // variance over budget → amber
  redPct:         { type: Number, default: 10 },   // variance over budget → red
  roundTo:        { type: Number, default: 100 },  // payments rounded to this (1, 10, 100, 1000); the last payment takes the rest
  notes:          { type: String, default: '' },
  basedOn:        { type: String, default: '' },   // e.g. "2026 actual + 4%"
  lines:          { type: [BudgetLineSchema], default: [] },
  history:        { type: [{ at: Date, by: String, action: String, note: String, total: Number }], default: [] },
  preparedBy:     { type: String, default: '' },
  approvedBy:     { type: String, default: '' },
  approvedAt:     { type: Date },
}, { timestamps: true });

export default mongoose.model('Budget', BudgetSchema);
