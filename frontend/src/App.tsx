import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { useEffect, lazy, Suspense } from 'react';
import { Toaster } from 'react-hot-toast';
import { startServerWarmup } from './utils/api';

// Kick off server warm-up immediately at module load — before any component mounts
startServerWarmup();
import { AuthProvider } from './context/AuthContext';
import { EmployeeProvider } from './context/EmployeeContext';
import Layout from './components/layout/Layout';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import PreventiveMaintenance from './pages/PreventiveMaintenance';
import BreakdownMaintenance from './pages/BreakdownMaintenance';
import AssetManagement from './pages/AssetManagement';
import SpareParts from './pages/SpareParts';
import SpareConsumption from './pages/SpareConsumption';
import SpareRequests from './pages/SpareRequests';
import WorkOrders from './pages/WorkOrders';
import Projects from './pages/Projects';
import AreaLoadCard from './pages/AreaLoadCard';
import HvLoadCard from './pages/HvLoadCard';
import LvLoadCard from './pages/LvLoadCard';
import ElectricalBom from './pages/ElectricalBom';
import Calibration from './pages/Calibration';
import Safety from './pages/Safety';
import PpeRequests from './pages/PpeRequests';
// loaded on first visit (own chunk) — keeps the main bundle under the offline-cache size limit
const SafetyStock = lazy(() => import('./pages/SafetyStock'));
import UserLogins from './pages/UserLogins';
import TaskList from './pages/TaskList';
import Manpower from './pages/Manpower';
import Employees from './pages/Employees';
import EmployeeProfile from './pages/EmployeeProfile';
import OrgChart from './pages/OrgChart';
import OrgChartSummary from './pages/OrgChartSummary';
import Attendance from './pages/Attendance';
import Reports from './pages/Reports';
import ESignature from './pages/ESignature';
import Budget from './pages/Budget';
import Settings from './pages/Settings';
import ActivityLog from './pages/ActivityLog';
import Placeholder from './pages/Placeholder';
import ContractorDashboard from './pages/ContractorDashboard';
import ContractMaster from './pages/ContractMaster';
import OutsourceEntry from './pages/OutsourceEntry';
import OutsourceReport from './pages/OutsourceReport';
import EquipmentMaster from './pages/EquipmentMaster';
import Training from './pages/Training';
import EquipmentEntry from './pages/EquipmentEntry';
import AccessoriesEntry from './pages/AccessoriesEntry';
import RentalReport from './pages/RentalReport';
import FinanceDashboard from './pages/FinanceDashboard';
import MachineMaster from './pages/MachineMaster';
import PurchaseRFQ from './pages/PurchaseRFQ';
import PurchasePO from './pages/PurchasePO';
import PurchaseFollowup from './pages/PurchaseFollowup';
import PurchaseCosting from './pages/PurchaseCosting';
import ServiceOrders from './pages/ServiceOrders';
import FinanceEIPurReport from './pages/FinanceEIPurReport';
import AMC from './pages/AMC';
import JobTracker from './pages/JobTracker';
import Notifications from './pages/Notifications';
import ShiftHandover from './pages/ShiftHandover';
import MaterialRequests from './pages/MaterialRequests';
import ToolsLog from './pages/ToolsLog';
import ToolsMaster from './pages/ToolsMaster';
import ToolCustody from './pages/ToolCustody';
import QualityModule from './pages/QualityModule';
import IsoModule from './pages/IsoModule';

function KeepAlive() {
  useEffect(() => {
    const ping = () => fetch('/api/health').catch(() => {});
    const id = setInterval(ping, 8 * 60 * 1000); // every 8 minutes (Render sleeps at 15 min)
    return () => clearInterval(id);
  }, []);
  return null;
}

export default function App() {
  return (
    <AuthProvider>
      <KeepAlive />
      <EmployeeProvider>
      <BrowserRouter>
        <Toaster
          position="top-right"
          toastOptions={{
            style: { background: '#1e293b', border: '1px solid rgba(59,130,246,0.4)', color: '#f1f5f9', fontSize: 13, maxWidth: 420 },
            success: { style: { background: '#14532d', border: '1px solid #22c55e', color: '#bbf7d0' }, iconTheme: { primary: '#22c55e', secondary: '#14532d' } },
            error: { style: { background: '#450a0a', border: '1px solid #ef4444', color: '#fecaca' }, iconTheme: { primary: '#ef4444', secondary: '#450a0a' } },
          }}
        />
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route element={<Layout />}>
            <Route index element={<Navigate to="/dashboard" replace />} />
            <Route path="/dashboard" element={<Dashboard />} />
            {/* Maintenance */}
            <Route path="/pm" element={<PreventiveMaintenance />} />
            <Route path="/breakdowns" element={<BreakdownMaintenance />} />
            <Route path="/work-orders" element={<WorkOrders />} />
            <Route path="/predictive" element={<Placeholder title="Predictive Maintenance" description="Vibration monitoring, thermography, motor current analysis, bearing health, insulation resistance testing, and AI-powered failure prediction." />} />
            {/* Assets */}
            <Route path="/assets" element={<AssetManagement />} />
            <Route path="/machines" element={<MachineMaster />} />
            <Route path="/calibration" element={<Calibration />} />
            {/* AMC */}
            <Route path="/amc" element={<AMC />} />
            <Route path="/job-tracker" element={<JobTracker />} />
            <Route path="/handover" element={<ShiftHandover />} />
            <Route path="/material-requests" element={<MaterialRequests />} />
            <Route path="/tools-log" element={<ToolsLog />} />
            <Route path="/tools-master" element={<ToolsMaster />} />
            <Route path="/tool-custody" element={<ToolCustody />} />
            {/* Spare Parts */}
            <Route path="/spare-parts" element={<SpareParts />} />
            <Route path="/spare-consumption" element={<SpareConsumption />} />
            <Route path="/spare-requests" element={<SpareRequests />} />
            {/* Energy */}
            <Route path="/energy" element={<AreaLoadCard key="load" mode="load" />} />
            <Route path="/energy/consumption" element={<AreaLoadCard key="cost" mode="cost" />} />
            <Route path="/energy/hv-load" element={<HvLoadCard />} />
            <Route path="/energy/lv-load" element={<LvLoadCard />} />
            <Route path="/energy/bom" element={<ElectricalBom />} />
            <Route path="/utility" element={<Placeholder title="Utility Monitoring" description="Real-time monitoring of electricity, diesel, water, compressed air, cooling water, chilled water, boiler, and steam consumption." />} />
            {/* Projects */}
            <Route path="/projects" element={<Projects />} />
            {/* Safety */}
            <Route path="/safety" element={<Safety />} />
            <Route path="/safety/ppe" element={<PpeRequests />} />
            <Route path="/safety/stock" element={<Suspense fallback={<div className="glass-card" style={{ padding: 32, textAlign: 'center', color: '#64748B' }}>Loading…</div>}><SafetyStock /></Suspense>} />
            <Route path="/user-logins" element={<UserLogins />} />
            <Route path="/tasks/manager" element={<TaskList key="m" mode="manager" />} />
            <Route path="/tasks/engineer" element={<TaskList key="e" mode="engineer" />} />
            <Route path="/tasks/master" element={<TaskList key="t" mode="master" />} />
            <Route path="/shutdown" element={<Placeholder title="Shutdown Planning" description="Plan and manage plant shutdowns with activity scheduling, resource planning, material requirements, safety permits, and progress tracking." />} />
            {/* Employees */}
            <Route path="/employees" element={<Employees />} />
            <Route path="/employees/:id" element={<EmployeeProfile />} />
            <Route path="/org-chart" element={<OrgChart />} />
            <Route path="/org-chart/summary" element={<OrgChartSummary />} />
            <Route path="/attendance" element={<Attendance />} />
            {/* Manpower */}
            <Route path="/manpower" element={<Manpower />} />
            <Route path="/training" element={<Training />} />
            {/* Finance */}
            <Route path="/budget" element={<Budget />} />
            <Route path="/vendors" element={<Placeholder title="Vendor Management" description="Vendor details, AMC contracts, service history, performance ratings, and invoice management." />} />
            {/* ISO & Quality */}
            <Route path="/iso" element={<IsoModule />} />
            <Route path="/iso/:std" element={<IsoModule />} />
            <Route path="/quality" element={<QualityModule />} />
            {/* Other */}
            <Route path="/logbook" element={<Placeholder title="Daily Logbook" description="Shift log with events, power failures, breakdowns, PM completions, safety observations, production losses, and digital signatures." />} />
            {/* Outsource / Contractor */}
            <Route path="/contractor" element={<ContractorDashboard />} />
            <Route path="/contractor/contracts" element={<ContractMaster />} />
            <Route path="/contractor/entry" element={<OutsourceEntry />} />
            <Route path="/contractor/report" element={<OutsourceReport />} />
            {/* Rental Equipment */}
            <Route path="/rental/equipment" element={<EquipmentMaster />} />
            <Route path="/rental/entry" element={<EquipmentEntry />} />
            <Route path="/rental/accessories" element={<AccessoriesEntry />} />
            <Route path="/rental/report" element={<RentalReport />} />
            {/* Purchase */}
            <Route path="/purchase/rfq"      element={<PurchaseRFQ />} />
            <Route path="/purchase/po"       element={<PurchasePO />} />
            <Route path="/purchase/followup" element={<PurchaseFollowup />} />
            <Route path="/purchase/costing"  element={<PurchaseCosting />} />
            <Route path="/purchase/service"  element={<ServiceOrders />} />
            {/* Finance */}
            <Route path="/finance/costing"        element={<FinanceDashboard />} />
            <Route path="/finance/ei-pur-report"  element={<FinanceEIPurReport />} />
            <Route path="/reports" element={<Reports />} />
            <Route path="/signature" element={<ESignature />} />
            <Route path="/notifications" element={<Notifications />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="/activity-log" element={<ActivityLog />} />
          </Route>
          <Route path="*" element={<Navigate to="/dashboard" replace />} />
        </Routes>
      </BrowserRouter>
      </EmployeeProvider>
    </AuthProvider>
  );
}

