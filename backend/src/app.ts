import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import mongoSanitize from 'express-mongo-sanitize';
import compression from 'compression';
import authRoutes from './routes/auth';
import { authenticate, authorize, readOnlyForGuests, engineerWriteScope, moduleAccess } from './middleware/auth';
import { recordActivity } from './middleware/activityLog';
import activityLogRoutes from './routes/activityLog';
import breakdownRoutes from './routes/breakdowns';
import employeeRoutes from './routes/employees';
import orgPositionRoutes from './routes/orgPositions';
import attendanceRoutes from './routes/attendance';
import overtimeRoutes from './routes/overtime';
import contractRoutes from './routes/contracts';
import outsourceRoutes from './routes/outsource';
import equipmentRoutes from './routes/equipment';
import equipmentEntryRoutes from './routes/equipmentEntries';
import accessoryRoutes from './routes/accessories';
import accessoryInvoiceRoutes from './routes/accessoryInvoices';
import assetRoutes from './routes/assets';
import purchaseRFQRoutes from './routes/purchaseRFQ';
import purchaseFollowupRoutes from './routes/purchaseFollowup';
import purchasePORoutes from './routes/purchasePO';
import serviceOrderRoutes from './routes/serviceOrders';
import notificationRoutes from './routes/notifications';
import handoverRoutes from './routes/handovers';
import machineRoutes from './routes/machines';
import calibrationRoutes from './routes/calibration';
import amcRoutes from './routes/amc';
import budgetRoutes from './routes/budget';
import projectRoutes from './routes/projects';
import pendingJobRoutes from './routes/pendingJobs';
import materialRequestRoutes from './routes/materialRequests';
import { toolRouter, loanRouter, receiptRouter, damageRouter, clearanceRouter, selfAuditRouter } from './routes/tools';
import ppeRoutes from './routes/ppe';
import safetyStockRoutes from './routes/safetyStock';
import accessLevelRoutes from './routes/accessLevels';
import systemRoutes from './routes/system';
import signatureRoutes from './routes/signature';
import userRoutes from './routes/users';
import taskRoutes from './routes/tasks';
import hvRoutes from './routes/hv';
import lvRoutes from './routes/lv';
import isoRoutes from './routes/iso';
import followupJobRoutes from './routes/followupJobs';
import reminderRoutes from './routes/reminders';
import sparePartRoutes from './routes/spareParts';
import spareIssueRoutes from './routes/spareIssues';
import qualityRoutes from './routes/quality';
import reportEmailRoutes from './routes/reportEmail';
const CLIENT_ORIGIN = process.env.CLIENT_URL || 'http://localhost:3000';
if (!process.env.CLIENT_URL) {
  console.warn('⚠️  CLIENT_URL is not set — CORS is falling back to localhost:3000. Set it in production.');
}

const app = express();
app.set('trust proxy', 1);   // behind Render's proxy: use the client IP for login rate-limiting
app.use(compression());      // gzip all responses — reduces bandwidth by ~70%
app.use(helmet());
app.use(cors({ origin: CLIENT_ORIGIN, credentials: true }));
// express-mongo-sanitize can't reassign req.query in Express 5 (getter-only); sanitize body/params manually
app.use((req, _res, next) => {
  if (req.body)   req.body   = mongoSanitize.sanitize(req.body);
  if (req.params) req.params = mongoSanitize.sanitize(req.params) as Record<string, string>;
  next();
});
app.get('/api/health', (_,res)=>res.json({status:'ok',service:'MMS API',version:'2.0.0'}));
// Public login route gets a 4 KB body cap to prevent unauthenticated DoS
app.use('/api/auth', express.json({ limit: '4kb' }), authRoutes);
// All other routes share the 2 MB limit (large enough for base64 images, small enough to limit abuse)
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true, limit: '2mb' }));
// ── Everything below requires a valid login; guests are read-only ──
app.use('/api', authenticate, moduleAccess, readOnlyForGuests, engineerWriteScope, recordActivity);   // every change is written to the activity log
app.use('/api/activity-log', authorize('manager', 'deputy_manager'), activityLogRoutes);
app.use('/api/system', authorize('manager', 'deputy_manager'), systemRoutes);
app.use('/api/signature', signatureRoutes);   // e-Signature: own signature image + signing log   // database usage
app.use('/api/breakdowns',breakdownRoutes);
app.use('/api/employees',employeeRoutes);
app.use('/api/org-positions',orgPositionRoutes);
app.use('/api/attendance',attendanceRoutes);
app.use('/api/overtime',overtimeRoutes);
app.use('/api/contracts',contractRoutes);
app.use('/api/outsource',outsourceRoutes);
app.use('/api/equipment',equipmentRoutes);
app.use('/api/equipment-entries',equipmentEntryRoutes);
app.use('/api/accessories',accessoryRoutes);
app.use('/api/accessory-invoices',accessoryInvoiceRoutes);
app.use('/api/assets',assetRoutes);
app.use('/api/purchase-rfq',purchaseRFQRoutes);
app.use('/api/purchase-followup',purchaseFollowupRoutes);
app.use('/api/purchase-po',purchasePORoutes);
app.use('/api/handovers', handoverRoutes);             // shift handover: incoming engineer accepts / takes over the open jobs
app.use('/api/notifications', notificationRoutes);   // personal notification board + acknowledgement
app.use('/api/service-orders', serviceOrderRoutes);   // material sent out for service / repair + gate pass
app.use('/api/machines',machineRoutes);
app.use('/api/calibration',calibrationRoutes);
app.use('/api/amc',amcRoutes);
app.use('/api/budget',budgetRoutes);           // E&I yearly budget: fixed / variable / project, monthly actuals
app.use('/api/projects',projectRoutes);
app.use('/api/pending-jobs',pendingJobRoutes);
app.use('/api/material-requests',materialRequestRoutes);
app.use('/api/iso',isoRoutes);              // ISO 9001 / 14001 / 45001 management system
app.use('/api/tools',toolRouter);            // Tools digital log: register
app.use('/api/tool-loans/received',receiptRouter); // Tools log: tools received / borrowed from others
app.use('/api/tool-loans',loanRouter);       // Tools digital log: issue / return
app.use('/api/tool-damage',damageRouter);    // Tool custody: damage / replacement slips
app.use('/api/tool-clearance',clearanceRouter); // Tool custody: resignation / transfer handover
app.use('/api/tool-self-audits',selfAuditRouter); // Tool custody: employee self-audit
app.use('/api/hv',hvRoutes);                  // Energy: 11 kV HV load card
app.use('/api/lv',lvRoutes);                  // Energy: 415 V LV panel load cards
app.use('/api/tasks',taskRoutes);              // Task list: routine + manual tasks (Manager / Engineer)
app.use('/api/users',userRoutes);              // Login management (Manager / Deputy)
app.use('/api/access-levels',accessLevelRoutes);   // User Logins → Access level (Manager / Deputy)
app.use('/api/ppe',ppeRoutes);
app.use('/api/safety-stock',safetyStockRoutes);   // Safety: electrical safety components stock, issue slips, RFQ                // Safety: PPE master list, monthly / project PPE requests
app.use('/api/followup-jobs',followupJobRoutes);
app.use('/api/reminders',reminderRoutes);
app.use('/api/spare-parts',sparePartRoutes);
app.use('/api/spare-issues',spareIssueRoutes);   // spare issue slips = spare consumption
app.use('/api/quality',qualityRoutes);
app.use('/api/report-email',reportEmailRoutes);
app.use((req,res)=>res.status(404).json({message:`Route ${req.originalUrl} not found`}));
// Catch-all error handler — keeps one failing request from taking the server down.
app.use((err: any, req: Request, res: Response, _next: NextFunction) => {
  console.error(`❌ ${req.method} ${req.originalUrl}:`, err?.message || err);
  if (res.headersSent) return;
  res.status(err?.status || 500).json({ message: err?.message || 'Server error' });
});
export default app;
