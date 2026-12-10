// @ts-nocheck
import { useState, useEffect, useRef } from 'react';
import {
  Package, DollarSign, Search, Download, Upload,
  Plus, Edit2, Trash2, RefreshCw, ChevronUp, ChevronDown, ChevronLeft,
  ChevronRight, X, Check, FileText, BarChart2, ClipboardList, TrendingUp, Printer, TrendingDown, Hourglass, PackagePlus, FileText as FileTextIcon, Eye, Hash,
} from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useEmployees } from '../context/EmployeeContext';
import { SPARE_USE_AREAS, SPARE_PURPOSES, SPARE_CATEGORIES, classifySpare, printIssueSlip, nextSpareCode, SPARE_DISCIPLINES, STANDARD_SPARE_CODE, guessDiscipline, previewCodes } from '../config/spares';
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip,
  ResponsiveContainer, Cell,
} from 'recharts';
import * as XLSX from 'xlsx';
import { RFQ_DEFAULT_FROM, RFQ_DEFAULT_EMAIL, RFQ_DEFAULT_PHONE, RFQ_DEFAULT_DEADLINE, toRfqUnit } from '../config/rfq';

const API = (import.meta as any).env?.VITE_API_URL || 'http://localhost:5000';
const STORES = [
  'All Stores',
  'Main Store', 'E&I Store', 'IT Store', 'Consumable Store', 'Other Stores',
  'Main Store - OEM Spare', 'Electrical Store - OEM Spare',
];
const STORE_COLORS: Record<string, string> = {
  'Main Store':                  '#3B82F6',
  'E&I Store':                   '#8B5CF6',
  'IT Store':                    '#22C55E',
  'Consumable Store':            '#0EA5E9',
  'Other Stores':                '#F59E0B',
  'Main Store - OEM Spare':      '#14B8A6',
  'Electrical Store - OEM Spare':'#EC4899',
};
/* OEM stores — cost included in project, shown separately as free-of-cost */
const OEM_STORES = ['Main Store - OEM Spare', 'Electrical Store - OEM Spare'];

/* Classify a spare into its effective display store:
   Main Store  + PO contains "OEM" → Main Store - OEM Spare
   E&I Store   + PO contains "OEM" → Electrical Store - OEM Spare
   Otherwise   → storeName as-is                                      */
function effectiveStore(s: any): string {
  const po = (s.poNumber || '').toLowerCase();
  if (po.includes('oem')) {
    if (s.storeName === 'Main Store') return 'Main Store - OEM Spare';
    if (s.storeName === 'E&I Store')  return 'Electrical Store - OEM Spare';
  }
  return s.storeName;
}
const CHART_COLORS = ['#3B82F6','#8B5CF6','#22C55E','#F59E0B','#EF4444','#06B6D4','#F97316','#EC4899','#10B981','#6366F1'];

const BLANK: any = {
  spareCode:'', itemName:'', category:'', area:'', storeName:'Main Store',
  unit:'Nos', currentStock:0, minStock:0, unitPrice:0, poNumber:'',
};
// Minimum stock reached: re-order level set and the stock is at or below it
const isLow = (s:any) => Number(s.minStock) > 0 && (Number(s.currentStock) || 0) <= Number(s.minStock);

function fmt(n: number) { return (n || 0).toLocaleString('en-AE'); }
function fmtAED(n: number) {
  const v = n || 0;
  if (v >= 1000000) return `AED ${(v/1000000).toFixed(2)}M`;
  if (v >= 1000)    return `AED ${(v/1000).toFixed(1)}K`;
  return `AED ${fmt(v)}`;
}

/* ─── MAIN PAGE ─────────────────────────────────────────────────────────── */
export default function SpareParts() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const canWrite  = !!user && user.role !== 'guest';                                   // Manager, Deputy, Engineer: add / edit / issue
  const isManager = user?.role === 'manager' || user?.role === 'deputy_manager';       // delete
  const [issueItem, setIssueItem] = useState<any>(null);
  const [issued,    setIssued]    = useState<any>(null);   // last slip, for the "print" banner
  const [showOut,   setShowOut]   = useState(false);       // include out-of-stock spares
  const [lowOnly,   setLowOnly]   = useState(false);       // only spares at / below minimum stock
  const [recvItem,  setRecvItem]  = useState<any>(null);   // receive more stock of a spare (same code)
  const [rfqSel,    setRfqSel]    = useState<Set<string>>(new Set());   // minimum-stock spares picked for one RFQ
  const [rfqGen,    setRfqGen]    = useState<any[]|null>(null);         // spares in the "Raise RFQ" window
  const [rfqDone,   setRfqDone]   = useState<any>(null);
  const [viewItem,  setViewItem]  = useState<any>(null);   // "View" window: details + full history of a spare
  const [recode,    setRecode]    = useState(false);       // convert old codes to the GT standard
  const [params, setParams] = useSearchParams();
  const [catFix,    setCatFix]    = useState<any[]|null>(null);   // review: spares whose category is not in the list
  const [catBusy,   setCatBusy]   = useState(false);
  const [spares,       setSpares]       = useState<any[]>([]);
  const [loading,      setLoading]      = useState(true);
  const [activeStore,  setActiveStore]  = useState('All Stores');
  const [activeTab,    setActiveTab]    = useState<'inventory'|'analytics'>('inventory');
  const [search,       setSearch]       = useState('');
  const [catFilter,    setCatFilter]    = useState('all');
  const [areaFilter,   setAreaFilter]   = useState('all');
  const [poFilter,     setPoFilter]     = useState('all');
  const [sortBy,       setSortBy]       = useState('itemName');
  const [sortDir,      setSortDir]      = useState<'asc'|'desc'>('asc');
  const [page,         setPage]         = useState(1);
  const PAGE = 15;

  const [showAdd,    setShowAdd]    = useState(false);
  const [editItem,   setEditItem]   = useState<any>(null);
  const [showImport, setShowImport] = useState(false);
  const [importRows, setImportRows] = useState<any[]>([]);
  const [importing,  setImporting]  = useState(false);
  const [importDone, setImportDone] = useState<any>(null);
  const importRef = useRef<HTMLInputElement>(null);

  useEffect(() => { fetchSpares(); }, []);
  // Deep links from Notifications → Team requests: ?low=1 (minimum stock reached), ?review=1 (category review)
  useEffect(() => { if (params.get('low')) { setLowOnly(true); setActiveTab('inventory'); setPage(1); } }, [params]);
  useEffect(() => {
    if (!params.get('review') || loading || !isManager) return;
    if (catPending.length) openCatFix();
    const p = new URLSearchParams(params); p.delete('review'); setParams(p, { replace: true });
  }, [params, loading]);

  async function fetchSpares() {
    setLoading(true);
    try {
      const r = await fetch(`${API}/api/spare-parts?limit=2000`);
      const d = await r.json();
      setSpares(d.items || []);
    } catch { setSpares([]); }
    setLoading(false);
  }

  /* derived — zero-stock items are hidden everywhere */
  const inStockSpares = (showOut || lowOnly) ? spares : spares.filter((s:any) => (s.currentStock || 0) > 0);   // a spare at 0 that has a minimum stock still shows under "Below minimum"
  const lowSpares = spares.filter(isLow);
  const oldCoded  = spares.filter((s:any) => !STANDARD_SPARE_CODE.test(String(s.spareCode||'')));
  /* effectiveStore-based tab filtering:
     "Main Store" tab → Main Store items that are NOT OEM
     "Main Store - OEM Spare" tab → Main Store items whose PO contains "OEM"
     "Electrical Store - OEM Spare" tab → E&I Store items whose PO contains "OEM" */
  const storeItems = activeStore === 'All Stores'
    ? inStockSpares
    : inStockSpares.filter((s:any) => effectiveStore(s) === activeStore);
  const usedCats = new Set(inStockSpares.map((s:any) => s.category).filter(Boolean));
  const categories = ['all', ...SPARE_CATEGORIES.filter(c => usedCats.has(c)), ...[...usedCats].filter((c:any) => !SPARE_CATEGORIES.includes(c)).sort()];
  const areas      = ['all', ...Array.from(new Set(inStockSpares.map((s:any) => s.area))).filter(Boolean).sort()];
  const poNumbers  = ['all', ...Array.from(new Set(inStockSpares.map((s:any) => s.poNumber))).filter(Boolean).sort()];

  const filtered = storeItems.filter((s:any) => {
    const t = search.toLowerCase();
    if (t && !s.itemName?.toLowerCase().includes(t) && !s.spareCode?.toLowerCase().includes(t) && !(s.oldCodes||[]).some((c:string)=>c.toLowerCase().includes(t))
           && !s.category?.toLowerCase().includes(t) && !s.poNumber?.toLowerCase().includes(t)
           && !s.area?.toLowerCase().includes(t)) return false;
    if (catFilter  !== 'all' && s.category !== catFilter)  return false;
    if (areaFilter !== 'all' && s.area     !== areaFilter) return false;
    if (poFilter   !== 'all' && s.poNumber !== poFilter)   return false;
    if (lowOnly && !isLow(s)) return false;
    return true;
  });

  const sorted = [...filtered].sort((a, b) => {
    const av = a[sortBy] ?? '', bv = b[sortBy] ?? '';
    if (typeof av === 'number') return sortDir === 'asc' ? av - bv : bv - av;
    return sortDir === 'asc' ? String(av).localeCompare(String(bv)) : String(bv).localeCompare(String(av));
  });

  const pageCount = Math.max(1, Math.ceil(sorted.length / PAGE));
  const pageItems = sorted.slice((page - 1) * PAGE, page * PAGE);

  function kpi(arr: any[]) {
    return {
      total:      arr.length,
      stockValue: arr.reduce((s, i) => s + (i.totalValue || 0), 0),
    };
  }
  const regularSpares = inStockSpares.filter((s:any) => !OEM_STORES.includes(effectiveStore(s)));
  const overallKpi = kpi(regularSpares);
  const storeKpi   = kpi(storeItems);

  const ALL_STORE_NAMES = ['Main Store','E&I Store','IT Store','Consumable Store','Other Stores','Main Store - OEM Spare','Electrical Store - OEM Spare'];
  const storeSummary = ALL_STORE_NAMES.map(store => {
    const items = inStockSpares.filter((s:any) => effectiveStore(s) === store);
    const isOEM = OEM_STORES.includes(store);
    return {
      store, isOEM, items: items.length,
      value: items.reduce((s, i) => s + (i.totalValue || 0), 0),
    };
  });

  function toggleSort(col: string) {
    if (sortBy === col) setSortDir(d => d === 'asc' ? 'desc' : 'asc');
    else { setSortBy(col); setSortDir('asc'); }
    setPage(1);
  }

  /* ─── Excel Export ─── */
  function handleExport() {
    const wb = XLSX.utils.book_new();
    const rows = spares.map((s:any) => ({
      'Spare Code':     s.spareCode,
      'Item Name':      s.itemName,
      'Category':       s.category,
      'Area':           s.area || '',
      'Store':          s.storeName,
      'Unit':           s.unit,
      'Current Stock':  s.currentStock,
      'Min Stock':      s.minStock || 0,
      'RFQ No':         s.rfqNo || '',
      'Unit Price (AED)': s.unitPrice,
      'Total Value (AED)':s.totalValue,
      'PO Number':      s.poNumber || '',
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'Spare Parts Inventory');
    const sumRows = storeSummary.map(s => ({
      'Store Name': s.store, 'Total Items': s.items, 'Inventory Value (AED)': s.value,
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(sumRows), 'Store Cost Summary');
    const now = new Date();
    const dd = String(now.getDate()).padStart(2,'0');
    const mm = String(now.getMonth()+1).padStart(2,'0');
    const yyyy = now.getFullYear();
    XLSX.writeFile(wb, `E&I Spare list_${dd}-${mm}-${yyyy}.xlsx`);
  }

  function handleDownloadTemplate() {
    const wb = XLSX.utils.book_new();
    const tpl = [{
      'Spare Code':'SP-001', 'Item Name':'Example Circuit Breaker', 'Category':'PANEL COMPONENT',
      'Area':'Furnace', 'Store':'Main Store', 'Unit':'Nos', 'Current Stock':10,
      'Unit Price':500, 'PO Number':'PO-2026-001',
    }];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(tpl), 'Import Template');
    XLSX.writeFile(wb, 'SpareParts_ImportTemplate.xlsx');
  }

  function handleImportFile(e: any) {
    const file = e.target.files?.[0]; if (!file) return;
    const reader = new FileReader();
    reader.onload = ev => {
      const wb = XLSX.read(ev.target!.result, { type: 'binary' });
      const ws = wb.Sheets[wb.SheetNames[0]];
      setImportRows(XLSX.utils.sheet_to_json(ws));
      setImportDone(null);
    };
    reader.readAsBinaryString(file);
  }

  async function handleImportConfirm() {
    setImporting(true);
    let added = 0, updated = 0, failed = 0;
    for (const row of importRows) {
      try {
        const importedStock = Number(row['Current Stock'] || 0);
        const unitPrice     = Number(row['Unit Price (AED)'] || row['Unit Price'] || 0);
        const spareCode     = String(row['Spare Code'] || '').trim();
        const itemName      = String(row['Item Name']  || '').trim();
        if (!spareCode || !itemName) { failed++; continue; }
        const existing = spares.find((s:any) => s.spareCode === spareCode);

        // When updating an existing item, preserve stock ledger (opening/received/issued)
        // and only update unit price + metadata. Export only has Current Stock, not the breakdown.
        const currentStock = existing ? existing.currentStock : importedStock;
        const openingStock = existing ? existing.openingStock : importedStock;
        const receivedQty  = existing ? existing.receivedQty  : 0;
        const issuedQty    = existing ? existing.issuedQty    : 0;

        const payload = {
          spareCode,
          itemName,
          category:     classifySpare(String(row['Category'] || ''), String(row['Item Name'] || '')),
          area:         String(row['Area']         || '').trim(),
          storeName:    String(row['Store']       || 'Main Store').trim(),
          unit:         String(row['Unit']        || 'Nos').trim(),
          openingStock,
          receivedQty,
          issuedQty,
          currentStock,
          unitPrice,
          totalValue:   currentStock * unitPrice,
          poNumber:     String(row['PO Number']   || '').trim(),
        };
        const method = existing ? 'PUT' : 'POST';
        const url = existing ? `${API}/api/spare-parts/${existing._id}` : `${API}/api/spare-parts`;
        const res = await fetch(url, { method, headers: {'Content-Type':'application/json'}, body: JSON.stringify(payload) });
        if (res.ok) { existing ? updated++ : added++; } else { failed++; }
      } catch { failed++; }
    }
    setImportDone({ added, updated, failed });
    setImporting(false);
    await fetchSpares();
  }

  async function handleSave(data: any) {
    const method = editItem ? 'PUT' : 'POST';
    const url    = editItem ? `${API}/api/spare-parts/${editItem._id}` : `${API}/api/spare-parts`;
    const res = await fetch(url, { method, headers: {'Content-Type':'application/json'}, body: JSON.stringify(data) });
    if (!res.ok) { const d = await res.json(); alert(d.message || 'Save failed'); return; }
    setShowAdd(false); setEditItem(null);
    await fetchSpares();
  }

  async function handleDelete(id: string) {
    if (!confirm('Delete this spare part?')) return;
    const r = await fetch(`${API}/api/spare-parts/${id}`, { method: 'DELETE' });
    if (!r.ok) { const d = await r.json().catch(()=>({})); alert(d.message || 'Delete failed'); return; }
    await fetchSpares();
  }

  // Spares whose category is not one of the standard categories, with the suggested one
  const catPending = spares.filter((s:any) => !SPARE_CATEGORIES.includes(s.category));
  function openCatFix() {
    setCatFix(catPending.map((s:any) => ({ id: s._id, spareCode: s.spareCode, itemName: s.itemName, from: s.category || '', to: classifySpare(s.category, s.itemName), on: true })));
  }
  async function applyCatFix() {
    const changes = (catFix||[]).filter(r => r.on && r.to).map(r => ({ id: r.id, category: r.to }));
    if (!changes.length) return;
    setCatBusy(true);
    const r = await fetch(`${API}/api/spare-parts/bulk-category`, { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ changes }) });
    const d = await r.json().catch(()=>({}));
    setCatBusy(false);
    if (!r.ok) { alert(d.message || 'Update failed'); return; }
    setCatFix(null); await fetchSpares(); alert(`${d.updated} spare(s) moved to the new categories.`);
  }

  async function handleIssue(data: any) {
    const r = await fetch(`${API}/api/spare-issues`, { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(data) });
    const d = await r.json().catch(()=>({}));
    if (!r.ok) { alert(d.message || 'Issue failed'); return; }
    setIssueItem(null); setIssued(d);
    await fetchSpares();
  }

  /* analytics */
  const storeCostChart = storeSummary.map(s => ({ name: s.store.replace(' Store',''), value: s.value }));
  const catCostChart   = Array.from(new Set(spares.map((s:any) => s.category))).filter(Boolean).map(cat => ({
    name: String(cat), value: spares.filter((s:any) => s.category === cat).reduce((a,s) => a+(s.totalValue||0),0),
  })).sort((a,b) => b.value-a.value).slice(0,10);
  const top10Chart = [...spares].sort((a,b) => b.totalValue-a.totalValue).slice(0,10).map((s:any) => ({
    name: (s.itemName||'').slice(0,18), value: s.totalValue,
  }));

  /* ─── RENDER ─────────────────────────────────────────────────────────── */
  return (
    <div style={{ display:'flex', flexDirection:'column', gap:16 }}>

      {/* Header */}
      <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', flexWrap:'wrap', gap:10 }}>
        <div style={{ display:'flex', alignItems:'center', gap:12 }}>
          <div style={{ width:40, height:40, borderRadius:10, background:'linear-gradient(135deg,#3B82F6,#6366F1)', display:'flex', alignItems:'center', justifyContent:'center' }}>
            <Package size={20} color="white" />
          </div>
          <div>
            <div style={{ fontSize:18, fontWeight:700, color:'#111827' }}>Spare Parts Inventory</div>
            <div style={{ fontSize:12, color:'#64748b' }}>{regularSpares.length} regular · {inStockSpares.length - regularSpares.length} OEM · {storeSummary.filter(s=>s.items>0).length} stores</div>
          </div>
        </div>
        <div style={{ display:'flex', gap:8, flexWrap:'wrap' }}>
          <button onClick={handleExport} style={{ display:'flex', alignItems:'center', gap:5, padding:'8px 13px', background:'#F0FDF4', border:'1px solid #BBF7D0', borderRadius:8, color:'#166534', fontSize:12, cursor:'pointer', fontWeight:500 }}>
            <Download size={13}/> Export Excel
          </button>
          <button onClick={()=>navigate('/spare-consumption')} style={{ display:'flex', alignItems:'center', gap:5, padding:'8px 13px', background:'#FFF7ED', border:'1px solid #FED7AA', borderRadius:8, color:'#C2410C', fontSize:12, cursor:'pointer', fontWeight:600 }}>
            <TrendingUp size={13}/> Spare Consumption
          </button>
          {canWrite && <button onClick={()=>{setShowImport(true);setImportRows([]);setImportDone(null);}} style={{ display:'flex', alignItems:'center', gap:5, padding:'8px 13px', background:'#EFF6FF', border:'1px solid #BFDBFE', borderRadius:8, color:'#1E40AF', fontSize:12, cursor:'pointer', fontWeight:500 }}>
            <Upload size={13}/> Import Excel
          </button>}
          <button onClick={fetchSpares} style={{ display:'flex', alignItems:'center', gap:5, padding:'8px 12px', background:'#F8FAFC', border:'1px solid #E2E8F0', borderRadius:8, color:'#64748b', fontSize:12, cursor:'pointer' }}>
            <RefreshCw size={13}/>
          </button>
          {canWrite && <button onClick={()=>{setEditItem(null);setShowAdd(true);}} style={{ display:'flex', alignItems:'center', gap:5, padding:'8px 14px', background:'linear-gradient(135deg,#3B82F6,#6366F1)', borderRadius:8, color:'white', fontSize:12, border:'none', cursor:'pointer', fontWeight:500 }}>
            <Plus size={13}/> Add Item
          </button>}
        </div>
      </div>

      {rfqDone && (
        <div data-rfq-done style={{ display:'flex', alignItems:'center', gap:10, padding:'10px 14px', borderRadius:10, background:'#EEF2FF', border:'1px solid #C7D2FE', color:'#3730A3', fontSize:13, flexWrap:'wrap' }}>
          <FileTextIcon size={16}/> <span><b>{rfqDone.rfqNo}</b> raised as Draft for {rfqDone.count} spare{rfqDone.count>1?'s':''}. Those spares now show the RFQ number in the Min Stock column. Add vendors and send it from the RFQ page.</span>
          <button onClick={()=>navigate('/purchase/rfq')} style={{ marginLeft:'auto', padding:'5px 12px', background:'white', border:'1px solid #C7D2FE', borderRadius:7, color:'#3730A3', fontSize:12, cursor:'pointer', fontWeight:600 }}>Open RFQ page</button>
          <button onClick={()=>setRfqDone(null)} style={{ background:'none', border:'none', cursor:'pointer', color:'#3730A3' }}><X size={15}/></button>
        </div>
      )}
      {issued && issued.status === 'Pending approval' && (
        <div data-issue-pending style={{ display:'flex', alignItems:'center', gap:10, padding:'10px 14px', borderRadius:10, background:'#FEFCE8', border:'1px solid #FDE68A', color:'#854D0E', fontSize:13, flexWrap:'wrap' }}>
          <Hourglass size={16}/> <span><b>{issued.slipNo}</b> — {issued.quantity} {issued.unit} of {issued.itemName} for {issued.issuedToName} sent to the Manager / Deputy for approval. The stock is taken (and the cost counted) once it is approved.</span>
          <button onClick={()=>navigate(`/spare-requests?q=${encodeURIComponent(issued.slipNo)}`)} style={{ marginLeft:'auto', padding:'5px 12px', background:'white', border:'1px solid #FDE68A', borderRadius:7, color:'#854D0E', fontSize:12, cursor:'pointer', fontWeight:600 }}>View slip</button>
          <button onClick={()=>setIssued(null)} style={{ background:'none', border:'none', cursor:'pointer', color:'#854D0E' }}><X size={15}/></button>
        </div>
      )}
      {issued && issued.status !== 'Pending approval' && (
        <div style={{ display:'flex', alignItems:'center', gap:10, padding:'10px 14px', borderRadius:10, background:'#F0FDF4', border:'1px solid #86EFAC', color:'#15803D', fontSize:13 }}>
          <Check size={16}/> <span><b>{issued.slipNo}</b> — {issued.quantity} {issued.unit} of {issued.itemName} issued to {issued.issuedToName}. Stock now {issued.stockAfter}. Recorded in Spare Consumption.</span>
          <button onClick={()=>printIssueSlip(issued)} style={{ marginLeft:'auto', display:'flex', alignItems:'center', gap:5, padding:'5px 12px', background:'white', border:'1px solid #86EFAC', borderRadius:7, color:'#15803D', fontSize:12, cursor:'pointer', fontWeight:600 }}><Printer size={13}/> Print slip</button>
          <button onClick={()=>setIssued(null)} style={{ background:'none', border:'none', cursor:'pointer', color:'#15803D' }}><X size={15}/></button>
        </div>
      )}

      {isManager && oldCoded.length > 0 && (
        <div data-recode-banner style={{ display:'flex', alignItems:'center', gap:10, padding:'10px 14px', borderRadius:10, background:'#EFF6FF', border:'1px solid #BFDBFE', color:'#1E40AF', fontSize:13, flexWrap:'wrap' }}>
          <Hash size={16}/> <span><b>{oldCoded.length}</b> spare{oldCoded.length>1?'s':''} still {oldCoded.length>1?'have':'has'} an old code (e.g. {oldCoded[0].spareCode}). Convert to the standard <b>GT-ELE-CAB-00001</b> code — the old code is kept and stays searchable.</span>
          <button data-recode-open onClick={()=>setRecode(true)} style={{ marginLeft:'auto', padding:'5px 12px', background:'white', border:'1px solid #BFDBFE', borderRadius:7, color:'#1E40AF', fontSize:12, cursor:'pointer', fontWeight:700 }}>Convert codes</button>
        </div>
      )}
      {isManager && catPending.length > 0 && (
        <div style={{ display:'flex', alignItems:'center', gap:10, padding:'10px 14px', borderRadius:10, background:'#FFFBEB', border:'1px solid #FCD34D', color:'#92400E', fontSize:13 }}>
          <Package size={16}/> <span><b>{catPending.length}</b> spare{catPending.length>1?'s':''} {catPending.length>1?'have':'has'} a category that is not in the standard list. Review the suggested categories and update in one go.</span>
          <button onClick={openCatFix} style={{ marginLeft:'auto', padding:'5px 12px', background:'white', border:'1px solid #FCD34D', borderRadius:7, color:'#92400E', fontSize:12, cursor:'pointer', fontWeight:700 }}>Review &amp; update</button>
        </div>
      )}

      {/* Overall KPI Cards */}
      <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fit,minmax(170px,1fr))', gap:12 }}>
        {[
          { label:'Total Items',      value:overallKpi.total,            icon:<Package size={18}/>,    color:'#3B82F6', bg:'#EFF6FF', brd:'#BFDBFE' },
          { label:'Total Stock Value',value:fmtAED(overallKpi.stockValue), icon:<DollarSign size={18}/>, color:'#22C55E', bg:'#F0FDF4', brd:'#BBF7D0' },
          { label:lowOnly ? 'Below minimum stock · showing only these (click to show all)' : 'Below minimum stock — click to list', value:lowSpares.length, icon:<TrendingDown size={18}/>,
            color:lowSpares.length ? '#DC2626' : '#64748B', bg:lowSpares.length ? '#FEF2F2' : '#F8FAFC', brd:lowOnly ? '#DC2626' : lowSpares.length ? '#FECACA' : '#E2E8F0',
            onClick:()=>{ setLowOnly(v=>!v); setActiveTab('inventory'); setPage(1); }, id:'low' },
        ].map((c:any)=>(
          <div key={c.label} data-kpi={c.id} onClick={c.onClick} style={{ background:c.bg, border:`1px solid ${c.brd}`, borderRadius:12, padding:'14px 18px', display:'flex', alignItems:'center', gap:12, cursor:c.onClick?'pointer':'default' }}>
            <div style={{ width:36, height:36, borderRadius:8, background:c.color+'20', display:'flex', alignItems:'center', justifyContent:'center', color:c.color }}>{c.icon}</div>
            <div>
              <div style={{ fontSize:22, fontWeight:700, color:'#111827' }}>{c.value}</div>
              <div style={{ fontSize:11, color:'#64748b' }}>{c.label}</div>
            </div>
          </div>
        ))}
      </div>

      {/* Store Selector Tabs */}
      <div style={{ display:'flex', gap:4, background:'#F1F5F9', padding:4, borderRadius:10, width:'fit-content', flexWrap:'wrap' }}>
        {STORES.map(store=>(
          <button key={store} onClick={()=>{setActiveStore(store);setPage(1);}} style={{
            padding:'6px 16px', borderRadius:7, border:'none', cursor:'pointer', fontSize:12, fontWeight:500,
            background: activeStore===store ? 'white' : 'none',
            color:      activeStore===store ? '#111827' : '#64748b',
            boxShadow:  activeStore===store ? '0 1px 4px rgba(0,0,0,0.1)' : 'none',
            transition:'all 0.15s',
          }}>
            {store}
          </button>
        ))}
      </div>

      {/* Per-Store KPI strip */}
      {activeStore !== 'All Stores' && (
        <div style={{ display:'grid', gridTemplateColumns:'repeat(2,1fr)', gap:12 }}>
          {[
            { label:`${activeStore} Items`, value:storeKpi.total,            color:STORE_COLORS[activeStore]||'#3B82F6' },
            { label:'Stock Value',          value:fmtAED(storeKpi.stockValue), color:'#22C55E' },
          ].map(c=>(
            <div key={c.label} style={{ background:'white', border:'1px solid #E5E7EB', borderTop:`3px solid ${c.color}`, borderRadius:10, padding:'14px 18px' }}>
              <div style={{ fontSize:22, fontWeight:700, color:'#111827' }}>{c.value}</div>
              <div style={{ fontSize:11, color:'#64748b', marginTop:2 }}>{c.label}</div>
            </div>
          ))}
        </div>
      )}

      {/* Store Cost Summary Table (All Stores view) */}
      {activeStore === 'All Stores' && (
        <div style={{ background:'white', borderRadius:12, border:'1px solid #E5E7EB', overflow:'hidden' }}>
          <div style={{ padding:'12px 18px', background:'#F8FAFC', borderBottom:'1px solid #E5E7EB', fontSize:13, fontWeight:600, color:'#111827', display:'flex', alignItems:'center', gap:8 }}>
            <BarChart2 size={14} style={{ color:'#3B82F6' }}/> Store-Wise Cost Summary
          </div>
          <table style={{ width:'100%', borderCollapse:'collapse', fontSize:13 }}>
            <thead>
              <tr style={{ background:'#F9FAFB' }}>
                {['Store','Total Items','Inventory Value'].map(h=>(
                  <th key={h} style={{ padding:'10px 16px', textAlign:h==='Store'?'left':'right', color:'#374151', fontWeight:600, fontSize:12, borderBottom:'1px solid #E5E7EB' }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {/* ── Regular stores ── */}
              {storeSummary.filter(s=>!s.isOEM).map((s,i)=>(
                <tr key={s.store} style={{ borderBottom:'1px solid #F3F4F6', background: i%2===0?'white':'#FAFAFA' }}>
                  <td style={{ padding:'10px 16px' }}>
                    <div style={{ display:'flex', alignItems:'center', gap:8 }}>
                      <div style={{ width:10, height:10, borderRadius:2, background:STORE_COLORS[s.store]||'#94a3b8', flexShrink:0 }}/>
                      <span style={{ color:'#374151', fontWeight:500 }}>{s.store}</span>
                    </div>
                  </td>
                  <td style={{ padding:'10px 16px', textAlign:'right', color:'#374151' }}>{s.items}</td>
                  <td style={{ padding:'10px 16px', textAlign:'right', color:'#22C55E', fontWeight:600 }}>AED {fmt(s.value)}</td>
                </tr>
              ))}
              {/* ── Subtotal regular ── */}
              <tr style={{ background:'#F0F9FF', borderTop:'2px solid #BFDBFE' }}>
                <td style={{ padding:'10px 16px', fontWeight:700, color:'#1E40AF' }}>Total (Regular Stores)</td>
                <td style={{ padding:'10px 16px', textAlign:'right', fontWeight:700, color:'#111827' }}>{overallKpi.total}</td>
                <td style={{ padding:'10px 16px', textAlign:'right', fontWeight:700, color:'#22C55E' }}>AED {fmt(overallKpi.stockValue)}</td>
              </tr>
              {/* ── OEM Spare separator ── */}
              <tr>
                <td colSpan={3} style={{ padding:'8px 16px', background:'#FFF7ED', borderTop:'2px solid #FED7AA', borderBottom:'1px solid #FED7AA' }}>
                  <div style={{ display:'flex', alignItems:'center', gap:8 }}>
                    <span style={{ fontSize:11, fontWeight:700, color:'#C2410C', textTransform:'uppercase', letterSpacing:0.5 }}>OEM Spares — Cost Included in Project (Free of Cost)</span>
                  </div>
                </td>
              </tr>
              {storeSummary.filter(s=>s.isOEM).map((s,i)=>(
                <tr key={s.store} style={{ borderBottom:'1px solid #F3F4F6', background: i%2===0?'#FFFBF5':'#FFF7ED' }}>
                  <td style={{ padding:'10px 16px' }}>
                    <div style={{ display:'flex', alignItems:'center', gap:8 }}>
                      <div style={{ width:10, height:10, borderRadius:2, background:STORE_COLORS[s.store]||'#94a3b8', flexShrink:0 }}/>
                      <span style={{ color:'#374151', fontWeight:500 }}>{s.store}</span>
                      <span style={{ fontSize:10, padding:'1px 6px', background:'#FED7AA', borderRadius:10, color:'#C2410C', fontWeight:600 }}>OEM</span>
                    </div>
                  </td>
                  <td style={{ padding:'10px 16px', textAlign:'right', color:'#374151' }}>{s.items}</td>
                  <td style={{ padding:'10px 16px', textAlign:'right', color:'#14B8A6', fontWeight:600 }}>Free of Cost</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Main Tabs */}
      <div style={{ display:'flex', gap:4, background:'#F1F5F9', padding:4, borderRadius:10, width:'fit-content' }}>
        {[{key:'inventory',label:'Inventory'},{key:'analytics',label:'Analytics & Reports'}].map(t=>(
          <button key={t.key} onClick={()=>setActiveTab(t.key as any)} style={{
            padding:'6px 18px', borderRadius:7, border:'none', cursor:'pointer', fontSize:12, fontWeight:500,
            background:activeTab===t.key?'white':'none',
            color:activeTab===t.key?'#111827':'#64748b',
            boxShadow:activeTab===t.key?'0 1px 4px rgba(0,0,0,0.1)':'none',
          }}>{t.label}</button>
        ))}
      </div>

      {/* ─── INVENTORY TAB ─── */}
      {activeTab === 'inventory' && (<>
        {/* Filter bar */}
        <div style={{ display:'flex', gap:8, flexWrap:'wrap', alignItems:'center' }}>
          <div style={{ position:'relative', flex:1, minWidth:200 }}>
            <Search size={13} style={{ position:'absolute', left:10, top:'50%', transform:'translateY(-50%)', color:'#94a3b8' }}/>
            <input value={search} onChange={e=>{setSearch(e.target.value);setPage(1);}} placeholder="Search code, name, category, PO number..."
              style={{ width:'100%', padding:'8px 12px 8px 30px', border:'1px solid #E2E8F0', borderRadius:8, fontSize:12, outline:'none', background:'white', color:'#374151', boxSizing:'border-box' }}/>
          </div>
          <select value={catFilter} onChange={e=>{setCatFilter(e.target.value);setPage(1);}} style={{ padding:'8px 10px', border:'1px solid #E2E8F0', borderRadius:8, fontSize:12, background:'white', color:'#374151', outline:'none' }}>
            {categories.map(c=><option key={String(c)} value={String(c)}>{c==='all'?'All Categories':String(c)}</option>)}
          </select>
          <select value={areaFilter} onChange={e=>{setAreaFilter(e.target.value);setPage(1);}} style={{ padding:'8px 10px', border:'1px solid #E2E8F0', borderRadius:8, fontSize:12, background:'white', color:'#374151', outline:'none' }}>
            {areas.map(a=><option key={String(a)} value={String(a)}>{a==='all'?'All Areas':String(a)}</option>)}
          </select>
          <select value={poFilter} onChange={e=>{setPoFilter(e.target.value);setPage(1);}} style={{ padding:'8px 10px', border:'1px solid #E2E8F0', borderRadius:8, fontSize:12, background:'white', color:'#374151', outline:'none', maxWidth:160 }}>
            {poNumbers.map(p=><option key={String(p)} value={String(p)}>{p==='all'?'All PO Numbers':String(p)}</option>)}
          </select>
          <label style={{ fontSize:12, color:'#475569', display:'flex', alignItems:'center', gap:4, whiteSpace:'nowrap' }}><input type="checkbox" checked={showOut} onChange={e=>{setShowOut(e.target.checked);setPage(1);}}/> Show out-of-stock</label>
          <label style={{ fontSize:12, color:lowOnly?'#DC2626':'#475569', fontWeight:lowOnly?700:400, display:'flex', alignItems:'center', gap:4, whiteSpace:'nowrap' }}><input data-low-filter type="checkbox" checked={lowOnly} onChange={e=>{setLowOnly(e.target.checked);setPage(1);}}/> Below minimum stock ({lowSpares.length})</label>
          <span style={{ fontSize:12, color:'#64748b' }}>{filtered.length} item{filtered.length!==1?'s':''}</span>
        </div>

        {/* Raise one RFQ for several minimum-stock spares */}
        {isManager && lowSpares.length > 0 && lowOnly && (()=>{
          const free = filtered.filter((s:any)=>isLow(s) && !s.rfqNo);
          return (
          <div data-rfq-bar style={{ display:'flex', alignItems:'center', gap:10, padding:'8px 12px', borderRadius:10, background:'#EEF2FF', border:'1px solid #C7D2FE', fontSize:12, color:'#3730A3', flexWrap:'wrap' }}>
            <FileTextIcon size={15}/>
            <span>Tick the spares to re-order and raise <b>one RFQ</b> for all of them.{lowSpares.length - lowSpares.filter((s:any)=>!s.rfqNo).length > 0 ? ` ${lowSpares.length - lowSpares.filter((s:any)=>!s.rfqNo).length} already on RFQ.` : ''}</span>
            {free.length > 0 && <button data-rfq-all onClick={()=>setRfqSel(sel=>sel.size===free.length ? new Set() : new Set(free.map((s:any)=>s._id)))} style={{ padding:'4px 10px', background:'white', border:'1px solid #C7D2FE', borderRadius:7, color:'#3730A3', fontSize:12, cursor:'pointer', fontWeight:600 }}>{rfqSel.size===free.length ? 'Clear' : `Select all (${free.length})`}</button>}
            <button data-rfq-raise disabled={!rfqSel.size} onClick={()=>setRfqGen(spares.filter((s:any)=>rfqSel.has(s._id)))} style={{ marginLeft:'auto', padding:'6px 14px', background:rfqSel.size?'#4F46E5':'#C7D2FE', border:'none', borderRadius:7, color:'white', fontSize:12, cursor:rfqSel.size?'pointer':'not-allowed', fontWeight:700 }}>Raise RFQ ({rfqSel.size})</button>
          </div>); })()}

        {/* Table */}
        <div style={{ background:'white', borderRadius:12, border:'1px solid #E5E7EB', overflow:'auto' }}>
          <table style={{ width:'100%', borderCollapse:'collapse', fontSize:12, minWidth:1200, tableLayout:'fixed' }}>
            <colgroup>
              <col style={{ width:156 }} /* Spare Code — GT-INST-CAB-00001 */ />
              <col style={{ width:'20%' }} /* Item Name */ />
              <col style={{ width:112 }} /* Category */ />
              <col style={{ width:82 }} /* Area */ />
              <col style={{ width:70 }} /* Store */ />
              <col style={{ width:50 }} /* Unit */ />
              <col style={{ width:88 }} /* Current Stock */ />
              <col style={{ width:80 }} /* Min Stock */ />
              <col style={{ width:72 }} /* Unit Price */ />
              <col style={{ width:82 }} /* Total Value */ />
              <col style={{ width:100 }} /* PO Number */ />
              <col style={{ width:222 }} /* Actions */ />
            </colgroup>
            <thead>
              <tr style={{ background:'#F9FAFB', borderBottom:'1px solid #E5E7EB' }}>
                {[
                  {key:'spareCode',    label:'Spare Code',    align:'left'},
                  {key:'itemName',     label:'Item Name',     align:'left'},
                  {key:'category',     label:'Category',      align:'left'},
                  {key:'area',         label:'Area',          align:'left'},
                  {key:'storeName',    label:'Store',         align:'left'},
                  {key:'unit',         label:'Unit',          align:'left'},
                  {key:'currentStock', label:'Current Stock', align:'center'},
                  {key:'minStock',     label:'Min Stock',     align:'center'},
                  {key:'unitPrice',    label:'Unit Price',    align:'center'},
                  {key:'totalValue',   label:'Total Value',   align:'right'},
                  {key:'poNumber',     label:'PO Number',     align:'left'},
                  {key:null,           label:'Actions',       align:'left'},
                ].map(h=>(
                  <th key={h.label} onClick={()=>h.key&&toggleSort(h.key)} style={{ padding:'10px 12px', textAlign:h.align as any, color:'#374151', fontWeight:600, fontSize:11, whiteSpace:'nowrap', cursor:h.key?'pointer':'default', userSelect:'none', overflow:'hidden' }}>
                    <span style={{ display:'inline-flex', alignItems:'center', justifyContent: h.align==='center'?'center':'flex-start', gap:3 }}>
                      {h.label}
                      {h.key && sortBy===h.key && (sortDir==='asc'?<ChevronUp size={11}/>:<ChevronDown size={11}/>)}
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={12} style={{ padding:40, textAlign:'center', color:'#94a3b8' }}>Loading inventory...</td></tr>
              ) : pageItems.length === 0 ? (
                <tr><td colSpan={12} style={{ padding:40, textAlign:'center', color:'#94a3b8' }}>No items found</td></tr>
              ) : pageItems.map((s:any, i:number)=>(
                <tr key={s._id} data-spare={s.spareCode} data-low={isLow(s)?'1':undefined} style={{ borderBottom:'1px solid #F3F4F6', background:isLow(s)?'#FEF2F2':i%2===0?'white':'#FAFAFA' }}>
                  <td title={`${s.spareCode}${(s.oldCodes||[]).length ? ' (was ' + s.oldCodes.join(', ') + ')' : ''} — click to view`} onClick={()=>setViewItem(s)} style={{ padding:'9px 10px', color:'#3B82F6', fontFamily:'monospace', fontWeight:600, fontSize:11, whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis', cursor:'pointer' }}>
                    {s.spareCode}
                    {(s.oldCodes||[]).length > 0 && <div style={{ fontSize:9.5, color:'#94A3B8', fontWeight:500 }}>was {s.oldCodes[s.oldCodes.length-1]}</div>}
                  </td>
                  <td style={{ padding:'9px 12px', color:'#111827', fontWeight:500, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{s.itemName}</td>
                  <td style={{ padding:'9px 12px', overflow:'hidden' }}><span style={{ padding:'2px 7px', background:'#F1F5F9', borderRadius:20, color:'#374151', fontSize:10 }}>{s.category}</span></td>
                  <td style={{ padding:'9px 12px', color:'#374151', fontSize:11, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{s.area || '—'}</td>
                  <td style={{ padding:'9px 12px', overflow:'hidden' }}>
                    <span style={{ padding:'2px 7px', background:(STORE_COLORS[s.storeName]||'#94a3b8')+'20', borderRadius:20, color:STORE_COLORS[s.storeName]||'#64748b', fontSize:10, fontWeight:600 }}>
                      {(s.storeName||'').replace(' Store','')}
                    </span>
                  </td>
                  <td style={{ padding:'9px 12px', color:'#64748b', textAlign:'center' }}>{s.unit}</td>
                  <td style={{ padding:'9px 12px', textAlign:'center' }}>
                    <span style={{ fontWeight:700, fontSize:14, color:(s.currentStock||0) > 0 ? '#22C55E' : '#DC2626' }}>{s.currentStock||0}</span>
                    {(s.issuedQty||0) > 0 && <div style={{ fontSize:9, color:'#94A3B8' }}>{s.issuedQty} issued</div>}
                  </td>
                  <td data-min style={{ padding:'9px 8px', textAlign:'center' }}>
                    {Number(s.minStock) > 0 ? <>
                      <span style={{ fontWeight:700, fontSize:13, color:isLow(s)?'#DC2626':'#475569' }}>{s.minStock}</span>
                      {isLow(s) && !s.rfqNo && <div style={{ display:'flex', width:'fit-content', alignItems:'center', gap:2, margin:'2px auto 0', padding:'1px 6px', borderRadius:10, background:'#DC2626', color:'#fff', fontSize:9, fontWeight:800, whiteSpace:'nowrap' }}><TrendingDown size={9}/> {(Number(s.currentStock)||0) <= 0 ? 'OUT' : 'RE-ORDER'}</div>}
                      {isLow(s) && !s.rfqNo && isManager && lowOnly && <div><input data-rfq-pick={s.spareCode} type="checkbox" title="Add to the RFQ" checked={rfqSel.has(s._id)} onChange={e=>setRfqSel(sel=>{ const n = new Set(sel); e.target.checked ? n.add(s._id) : n.delete(s._id); return n; })} style={{ marginTop:3, cursor:'pointer' }}/></div>}
                    </> : <span style={{ color:'#CBD5E1' }}>—</span>}
                    {s.rfqNo && <div data-rfq-no title={`RFQ raised${s.rfqAt ? ' on ' + new Date(s.rfqAt).toLocaleDateString('en-GB') : ''} — cleared when the stock is received`} style={{ marginTop:2, fontSize:9.5, fontWeight:800, color:'#4F46E5', fontFamily:'monospace', whiteSpace:'nowrap' }}>RFQ {String(s.rfqNo).replace(/^RFQ-/,'')}</div>}
                  </td>
                  <td style={{ padding:'9px 12px', textAlign:'center', color:'#374151' }}>AED {fmt(s.unitPrice)}</td>
                  <td style={{ padding:'9px 12px', textAlign:'right', color:'#22C55E', fontWeight:600 }}>AED {fmt(s.totalValue)}</td>
                  <td style={{ padding:'9px 12px', color:'#6366F1', fontFamily:'monospace', fontSize:11, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{s.poNumber || '—'}</td>
                  <td style={{ padding:'9px 10px' }}>
                    <div style={{ display:'flex', gap:4 }}>
                      <button data-view title="View details & history" onClick={()=>setViewItem(s)} style={{ padding:'4px 8px', background:'#F8FAFC', border:'1px solid #CBD5E1', borderRadius:6, color:'#334155', cursor:'pointer', display:'flex', alignItems:'center' }}><Eye size={12}/></button>
                      {canWrite && (s.currentStock||0) > 0 && <button title="Issue (full or partial)" onClick={()=>setIssueItem(s)} style={{ padding:'4px 8px', background:'#FFF7ED', border:'1px solid #FED7AA', borderRadius:6, color:'#C2410C', cursor:'pointer', display:'flex', alignItems:'center', gap:3, fontSize:11, fontWeight:700 }}><ClipboardList size={11}/> Issue</button>}
                      {canWrite && <button data-receive title="Receive stock (purchase) — same spare code" onClick={()=>setRecvItem(s)} style={{ padding:'4px 8px', background:'#F0FDF4', border:'1px solid #BBF7D0', borderRadius:6, color:'#15803D', cursor:'pointer', display:'flex', alignItems:'center', gap:2, fontSize:11, fontWeight:800 }}><PackagePlus size={12}/>+</button>}
                      {canWrite && <button title="Edit" onClick={()=>{setEditItem(s);setShowAdd(true);}} style={{ padding:'4px 8px', background:'#EFF6FF', border:'1px solid #BFDBFE', borderRadius:6, color:'#3B82F6', cursor:'pointer', display:'flex', alignItems:'center' }}><Edit2 size={11}/></button>}
                      {isManager && <button title="Delete" onClick={()=>handleDelete(s._id)} style={{ padding:'4px 8px', background:'#FFF5F5', border:'1px solid #FECACA', borderRadius:6, color:'#EF4444', cursor:'pointer', display:'flex', alignItems:'center' }}><Trash2 size={11}/></button>}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        {pageCount > 1 && (
          <div style={{ display:'flex', alignItems:'center', justifyContent:'center', gap:6 }}>
            <button onClick={()=>setPage(p=>Math.max(1,p-1))} disabled={page===1} style={{ padding:'6px 10px', border:'1px solid #E2E8F0', borderRadius:6, background:'white', color:page===1?'#CBD5E1':'#374151', cursor:page===1?'not-allowed':'pointer' }}>
              <ChevronLeft size={14}/>
            </button>
            {Array.from({length:Math.min(7,pageCount)},(_,i)=>{
              let p = i+1;
              if (pageCount>7) {
                if (page<=4) p=i+1;
                else if (page>=pageCount-3) p=pageCount-6+i;
                else p=page-3+i;
              }
              return (
                <button key={p} onClick={()=>setPage(p)} style={{ width:30, height:30, border:'1px solid #E2E8F0', borderRadius:6, background:p===page?'#3B82F6':'white', color:p===page?'white':'#374151', cursor:'pointer', fontSize:12 }}>{p}</button>
              );
            })}
            <button onClick={()=>setPage(p=>Math.min(pageCount,p+1))} disabled={page===pageCount} style={{ padding:'6px 10px', border:'1px solid #E2E8F0', borderRadius:6, background:'white', color:page===pageCount?'#CBD5E1':'#374151', cursor:page===pageCount?'not-allowed':'pointer' }}>
              <ChevronRight size={14}/>
            </button>
            <span style={{ fontSize:12, color:'#64748b' }}>Page {page} of {pageCount}</span>
          </div>
        )}
      </>)}

      {/* ─── ANALYTICS TAB ─── */}
      {activeTab === 'analytics' && (
        <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:16 }}>
          <div style={{ background:'white', borderRadius:12, border:'1px solid #E5E7EB', padding:20 }}>
            <div style={{ fontSize:13, fontWeight:600, color:'#111827', marginBottom:16 }}>Inventory Value by Store</div>
            <ResponsiveContainer width="100%" height={200}>
              <BarChart data={storeCostChart}>
                <CartesianGrid strokeDasharray="3 3" stroke="#F3F4F6"/>
                <XAxis dataKey="name" tick={{fontSize:11,fill:'#64748b'}} axisLine={false} tickLine={false}/>
                <YAxis tick={{fontSize:11,fill:'#64748b'}} axisLine={false} tickLine={false} tickFormatter={(v:any)=>`AED ${(v/1000).toFixed(0)}K`}/>
                <Tooltip formatter={(v:any)=>[`AED ${Number(v).toLocaleString('en-AE')}`, 'Value']} contentStyle={{background:'white',border:'1px solid #E5E7EB',borderRadius:8,fontSize:12}}/>
                <Bar dataKey="value" radius={[4,4,0,0]}>
                  {storeCostChart.map((_,idx)=><Cell key={idx} fill={Object.values(STORE_COLORS)[idx]||'#3B82F6'}/>)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div style={{ background:'white', borderRadius:12, border:'1px solid #E5E7EB', padding:20 }}>
            <div style={{ fontSize:13, fontWeight:600, color:'#111827', marginBottom:16 }}>Value by Category (Top 10)</div>
            <ResponsiveContainer width="100%" height={200}>
              <BarChart data={catCostChart} layout="vertical">
                <CartesianGrid strokeDasharray="3 3" stroke="#F3F4F6"/>
                <XAxis type="number" tick={{fontSize:10,fill:'#64748b'}} axisLine={false} tickLine={false} tickFormatter={(v:any)=>`AED ${(v/1000).toFixed(0)}K`}/>
                <YAxis type="category" dataKey="name" tick={{fontSize:10,fill:'#374151'}} axisLine={false} tickLine={false} width={80}/>
                <Tooltip formatter={(v:any)=>[`AED ${Number(v).toLocaleString('en-AE')}`, 'Value']} contentStyle={{background:'white',border:'1px solid #E5E7EB',borderRadius:8,fontSize:12}}/>
                <Bar dataKey="value" radius={[0,4,4,0]}>
                  {catCostChart.map((_,idx)=><Cell key={idx} fill={CHART_COLORS[idx%CHART_COLORS.length]}/>)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div style={{ background:'white', borderRadius:12, border:'1px solid #E5E7EB', padding:20, gridColumn:'1/-1' }}>
            <div style={{ fontSize:13, fontWeight:600, color:'#111827', marginBottom:16 }}>Top 10 High Value Spare Parts</div>
            <ResponsiveContainer width="100%" height={220}>
              <BarChart data={top10Chart}>
                <CartesianGrid strokeDasharray="3 3" stroke="#F3F4F6"/>
                <XAxis dataKey="name" tick={{fontSize:10,fill:'#64748b'}} axisLine={false} tickLine={false}/>
                <YAxis tick={{fontSize:11,fill:'#64748b'}} axisLine={false} tickLine={false} tickFormatter={(v:any)=>`AED ${(v/1000).toFixed(0)}K`}/>
                <Tooltip formatter={(v:any)=>[`AED ${Number(v).toLocaleString('en-AE')}`, 'Total Value']} contentStyle={{background:'white',border:'1px solid #E5E7EB',borderRadius:8,fontSize:12}}/>
                <Bar dataKey="value" radius={[4,4,0,0]}>
                  {top10Chart.map((_,idx)=><Cell key={idx} fill={CHART_COLORS[idx%CHART_COLORS.length]}/>)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>

          {/* Store Cost Report with export */}
          <div style={{ background:'white', borderRadius:12, border:'1px solid #E5E7EB', padding:20, gridColumn:'1/-1' }}>
            <div style={{ fontSize:13, fontWeight:600, color:'#111827', marginBottom:12, display:'flex', alignItems:'center', gap:8 }}>
              <FileText size={14} style={{color:'#3B82F6'}}/> Store-Wise Cost Report
              <button onClick={()=>{
                const wb=XLSX.utils.book_new();
                XLSX.utils.book_append_sheet(wb,XLSX.utils.json_to_sheet(storeSummary.map(s=>({'Store':s.store,'Items':s.items,'Value (AED)':s.value}))),'Store Cost Summary');
                XLSX.writeFile(wb,`StoreCostSummary_${new Date().toISOString().slice(0,10)}.xlsx`);
              }} style={{ marginLeft:'auto', padding:'4px 10px', background:'#F0FDF4', border:'1px solid #BBF7D0', borderRadius:6, color:'#166534', fontSize:11, cursor:'pointer', display:'flex', alignItems:'center', gap:4 }}>
                <Download size={11}/> Export
              </button>
            </div>
            <table style={{ width:'100%', borderCollapse:'collapse', fontSize:12 }}>
              <thead>
                <tr style={{ background:'#F9FAFB' }}>
                  {['Store','Items','Inventory Value','% of Total'].map(h=>(
                    <th key={h} style={{ padding:'8px 12px', textAlign:h==='Store'?'left':'right', color:'#374151', fontWeight:600, fontSize:11, borderBottom:'1px solid #E5E7EB' }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {storeSummary.map((s,i)=>{
                  const pct = overallKpi.stockValue>0 ? ((s.value/overallKpi.stockValue)*100).toFixed(1) : '0.0';
                  return (
                    <tr key={s.store} style={{ borderBottom:'1px solid #F3F4F6', background:i%2===0?'white':'#FAFAFA' }}>
                      <td style={{ padding:'9px 12px' }}>
                        <div style={{ display:'flex', alignItems:'center', gap:8 }}>
                          <div style={{ width:10, height:10, borderRadius:2, background:STORE_COLORS[s.store]||'#94a3b8' }}/>
                          <span style={{ color:'#374151', fontWeight:500 }}>{s.store}</span>
                        </div>
                      </td>
                      <td style={{ padding:'9px 12px', textAlign:'right', color:'#374151' }}>{s.items}</td>
                      <td style={{ padding:'9px 12px', textAlign:'right', color:'#22C55E', fontWeight:600 }}>AED {fmt(s.value)}</td>
                      <td style={{ padding:'9px 12px', textAlign:'right' }}>
                        <div style={{ display:'flex', alignItems:'center', justifyContent:'flex-end', gap:8 }}>
                          <div style={{ width:60, height:6, background:'#F1F5F9', borderRadius:3, overflow:'hidden' }}>
                            <div style={{ width:`${pct}%`, height:'100%', background:STORE_COLORS[s.store]||'#3B82F6', borderRadius:3 }}/>
                          </div>
                          <span style={{ color:'#64748b', fontSize:11, minWidth:36 }}>{pct}%</span>
                        </div>
                      </td>
                    </tr>
                  );
                })}
                <tr style={{ background:'#F0F9FF', borderTop:'2px solid #BFDBFE' }}>
                  <td style={{ padding:'9px 12px', fontWeight:700, color:'#1E40AF' }}>Total</td>
                  <td style={{ padding:'9px 12px', textAlign:'right', fontWeight:700, color:'#111827' }}>{overallKpi.total}</td>
                  <td style={{ padding:'9px 12px', textAlign:'right', fontWeight:700, color:'#22C55E' }}>AED {fmt(overallKpi.stockValue)}</td>
                  <td style={{ padding:'9px 12px', textAlign:'right', color:'#64748b', fontSize:11 }}>100%</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Add/Edit Modal */}
      {showAdd && <AddEditModal item={editItem} spares={spares} onSave={handleSave} onClose={()=>{setShowAdd(false);setEditItem(null);}}/>}
      {catFix && (
        <div onClick={()=>!catBusy&&setCatFix(null)} style={{ position:'fixed', inset:0, background:'rgba(0,0,0,0.45)', display:'flex', alignItems:'center', justifyContent:'center', zIndex:1000, padding:20 }}>
          <div onClick={e=>e.stopPropagation()} style={{ background:'white', borderRadius:16, width:'100%', maxWidth:900, maxHeight:'90vh', display:'flex', flexDirection:'column', boxShadow:'0 20px 60px rgba(0,0,0,0.15)' }}>
            <div style={{ padding:'16px 22px', borderBottom:'1px solid #E5E7EB', display:'flex', alignItems:'center' }}>
              <div><div style={{ fontSize:15, fontWeight:800, color:'#111827' }}>Move spares to the standard categories</div>
                <div style={{ fontSize:12, color:'#64748B' }}>Suggested from the old category and the item name — change any suggestion before updating. Untick to leave a spare as it is.</div></div>
              <button onClick={()=>setCatFix(null)} style={{ marginLeft:'auto', background:'none', border:'none', cursor:'pointer', color:'#64748b' }}><X size={18}/></button>
            </div>
            <div style={{ overflow:'auto', flex:1 }}>
              <table style={{ width:'100%', borderCollapse:'collapse', fontSize:12 }}>
                <thead><tr style={{ background:'#F9FAFB', position:'sticky', top:0 }}>
                  <th style={{ padding:'8px 10px', width:30 }}><input type="checkbox" checked={catFix.every(r=>r.on)} onChange={e=>setCatFix(cf=>cf!.map(r=>({ ...r, on:e.target.checked })))}/></th>
                  {['Spare code','Item name','Current category','New category'].map(h=><th key={h} style={{ padding:'8px 10px', textAlign:'left', color:'#374151', fontWeight:600 }}>{h}</th>)}
                </tr></thead>
                <tbody>{catFix.map((r,k)=>(
                  <tr key={r.id} style={{ borderTop:'1px solid #F3F4F6', opacity:r.on?1:0.5 }}>
                    <td style={{ padding:'6px 10px' }}><input type="checkbox" checked={r.on} onChange={e=>setCatFix(cf=>cf!.map((x,j)=>j===k?{ ...x, on:e.target.checked }:x))}/></td>
                    <td style={{ padding:'6px 10px', fontFamily:'monospace', color:'#3B82F6', whiteSpace:'nowrap' }}>{r.spareCode}</td>
                    <td style={{ padding:'6px 10px', color:'#111827' }}>{r.itemName}</td>
                    <td style={{ padding:'6px 10px', color:'#94A3B8' }}>{r.from || '—'}</td>
                    <td style={{ padding:'4px 10px' }}><select value={r.to} onChange={e=>setCatFix(cf=>cf!.map((x,j)=>j===k?{ ...x, to:e.target.value, on:true }:x))} style={{ padding:'5px 8px', border:'1px solid #E2E8F0', borderRadius:6, fontSize:12, fontWeight:600, color: r.to==='OTHERS' ? '#B45309' : '#15803D' }}>{SPARE_CATEGORIES.map(c=><option key={c}>{c}</option>)}</select></td>
                  </tr>))}</tbody>
              </table>
            </div>
            <div style={{ padding:'12px 22px', borderTop:'1px solid #E5E7EB', display:'flex', alignItems:'center', gap:8 }}>
              <span style={{ fontSize:12, color:'#64748B' }}>{catFix.filter(r=>r.on).length} of {catFix.length} selected · {catFix.filter(r=>r.on && r.to==='OTHERS').length} go to OTHERS</span>
              <button onClick={()=>setCatFix(null)} disabled={catBusy} style={{ marginLeft:'auto', padding:'8px 16px', border:'1px solid #E2E8F0', borderRadius:8, background:'white', fontSize:12, cursor:'pointer' }}>Cancel</button>
              <button onClick={applyCatFix} disabled={catBusy || !catFix.some(r=>r.on)} style={{ padding:'8px 18px', border:'none', borderRadius:8, background:'linear-gradient(135deg,#3B82F6,#6366F1)', color:'white', fontSize:12, fontWeight:700, cursor:'pointer' }}>{catBusy ? 'Updating…' : `Update ${catFix.filter(r=>r.on).length} spares`}</button>
            </div>
          </div>
        </div>
      )}
      {viewItem && <SpareViewModal item={spares.find((x:any)=>x._id===viewItem._id) || viewItem} canWrite={canWrite} onClose={()=>setViewItem(null)}
        onIssue={(s:any)=>{ setViewItem(null); setIssueItem(s); }} onReceive={(s:any)=>{ setViewItem(null); setRecvItem(s); }} onEdit={(s:any)=>{ setViewItem(null); setEditItem(s); setShowAdd(true); }}
        onOpenSlip={(no:string)=>navigate(`/spare-requests?q=${encodeURIComponent(no)}`)}/>}
      {recode && <RecodeModal spares={spares} onClose={()=>setRecode(false)} onDone={async(n:number)=>{ setRecode(false); await fetchSpares(); alert(`${n} spare code${n===1?'':'s'} converted to the standard. The old codes are kept (search still finds them).`); }}/>}
      {recvItem && <ReceiveModal item={recvItem} onClose={()=>setRecvItem(null)} onDone={async()=>{ setRecvItem(null); await fetchSpares(); }}/>}
      {rfqGen && <SpareRfqModal items={rfqGen} user={user} onClose={()=>setRfqGen(null)} onDone={async(d:any)=>{ setRfqGen(null); setRfqSel(new Set()); setRfqDone(d); await fetchSpares(); }}/>}
      {issueItem && <IssueModal item={issueItem} user={user} onIssue={handleIssue} onClose={()=>setIssueItem(null)}/>}

      {/* Import Modal */}
      {showImport && (
        <ImportModal
          importRows={importRows} importing={importing} importDone={importDone}
          onFileSelect={handleImportFile} onConfirm={handleImportConfirm}
          onDownloadTemplate={handleDownloadTemplate}
          onClose={()=>{setShowImport(false);setImportRows([]);setImportDone(null);if(importRef.current)importRef.current.value='';}}
          importRef={importRef}
        />
      )}
    </div>
  );
}

/* ─── ISSUE SLIP MODAL (full or partial quantity) ───────────────────────── */
export function IssueModal({ item, user, onIssue, onClose }: any) {
  const { employees } = useEmployees();
  const active = employees.filter((e:any) => e.status !== 'resigned' && e.status !== 'not_joined').sort((a:any,b:any)=>a.name.localeCompare(b.name));
  const key = (x: string) => (x||'').toLowerCase().replace(/^\s*(mr|mrs|ms|miss|dr)\b\.?/,'').replace(/[^a-z]/g,'');
  const me = active.find((e:any) => key(e.name) === key(user?.name||''));
  const t = new Date(); const today = `${t.getFullYear()}-${String(t.getMonth()+1).padStart(2,'0')}-${String(t.getDate()).padStart(2,'0')}`;
  const stock = item.currentStock || 0;
  const [f, setF] = useState<any>({ quantity: stock === 1 ? '1' : '', issuedToEmpId: me?.empId || '', issuedToName: me?.name || '', area: SPARE_USE_AREAS.includes(item.area) ? item.area : '', equipment: '', purpose: '', jobRef: '', issueDate: today, remarks: '' });
  const [busy, setBusy] = useState(false);
  const needsOk = !['manager','deputy_manager'].includes(user?.role);   // engineer's slip waits for the Manager / Deputy
  const qty = Number(f.quantity) || 0;
  const set = (k: string, v: any) => setF((x:any) => ({ ...x, [k]: v }));
  async function submit() {
    if (!(qty > 0)) return alert('Enter the quantity to issue.');
    if (qty > stock) return alert(`Only ${stock} ${item.unit} in stock.`);
    if (!f.issuedToName) return alert('Select who takes the spare.');
    if (!f.equipment.trim() && !f.purpose) return alert('Enter the equipment or the purpose.');
    setBusy(true); await onIssue({ ...f, spareId: item._id, quantity: qty }); setBusy(false);
  }
  const fs = { width:'100%', padding:'8px 10px', border:'1px solid #E2E8F0', borderRadius:8, fontSize:12, outline:'none', background:'white', color:'#374151', boxSizing:'border-box' as const };
  const ls = { fontSize:12, color:'#374151', display:'block', marginBottom:5, fontWeight:600 as const };
  return (
    <div onClick={()=>!busy&&onClose()} style={{ position:'fixed', inset:0, background:'rgba(0,0,0,0.45)', display:'flex', alignItems:'center', justifyContent:'center', zIndex:1000, padding:20 }}>
      <div onClick={e=>e.stopPropagation()} style={{ background:'white', borderRadius:16, width:'100%', maxWidth:640, boxShadow:'0 20px 60px rgba(0,0,0,0.15)', maxHeight:'92vh', overflowY:'auto' }}>
        <div style={{ padding:'16px 22px', borderBottom:'1px solid #E5E7EB', display:'flex', alignItems:'center' }}>
          <div><div style={{ fontSize:15, fontWeight:800, color:'#111827' }}>Issue Slip</div>
            <div style={{ fontSize:12, color:'#64748B' }}><b style={{ color:'#3B82F6', fontFamily:'monospace' }}>{item.spareCode}</b> · {item.itemName} · {item.storeName}</div></div>
          <button onClick={onClose} style={{ marginLeft:'auto', background:'none', border:'none', cursor:'pointer', color:'#64748b' }}><X size={18}/></button>
        </div>
        <div style={{ padding:'18px 22px', display:'grid', gridTemplateColumns:'1fr 1fr', gap:14 }}>
          <div style={{ gridColumn:'1/-1', display:'flex', gap:12, alignItems:'flex-end', background:'#F8FAFC', border:'1px solid #E2E8F0', borderRadius:10, padding:'10px 12px' }}>
            <div><div style={{ fontSize:11, color:'#64748B' }}>In stock</div><div style={{ fontSize:22, fontWeight:800, color:'#16A34A' }}>{stock} <span style={{ fontSize:12, color:'#64748B' }}>{item.unit}</span></div></div>
            <div style={{ flex:1 }}><label style={ls}>Quantity to issue *</label>
              <div style={{ display:'flex', gap:6 }}><input type="number" min={1} max={stock} autoFocus value={f.quantity} onChange={e=>set('quantity',e.target.value)} style={{ ...fs, fontSize:15, fontWeight:700 }}/>
                <button type="button" onClick={()=>set('quantity',String(stock))} style={{ padding:'0 12px', borderRadius:8, border:'1px solid #FED7AA', background:'#FFF7ED', color:'#C2410C', fontWeight:700, fontSize:12, cursor:'pointer', whiteSpace:'nowrap' }}>Full ({stock})</button></div></div>
            <div><div style={{ fontSize:11, color:'#64748B' }}>Balance after</div><div style={{ fontSize:22, fontWeight:800, color: qty > stock ? '#DC2626' : '#334155' }}>{stock - qty}</div></div>
          </div>
          {qty > 0 && item.unitPrice > 0 && <div style={{ gridColumn:'1/-1', fontSize:12, color:'#64748B', marginTop:-6 }}>Value: <b>AED {(qty*item.unitPrice).toLocaleString('en-US',{maximumFractionDigits:2})}</b> ({qty < stock ? 'partial issue' : 'full stock'})</div>}
          <div><label style={ls}>Issued to (employee) *</label>
            <select value={f.issuedToEmpId || (f.issuedToName ? 'name:'+f.issuedToName : '')} onChange={e=>{ const emp = active.find((x:any)=>x.empId===e.target.value); setF((x:any)=>({ ...x, issuedToEmpId: emp?.empId||'', issuedToName: emp?.name||'' })); }} style={fs}>
              <option value="">Select employee</option>
              {active.map((e:any)=><option key={e.id} value={e.empId}>{e.name} — {e.designation||'Employee'} ({e.empId})</option>)}
            </select></div>
          <div><label style={ls}>Issue date</label><input type="date" max={today} value={f.issueDate} onChange={e=>set('issueDate',e.target.value)} style={fs}/></div>
          <div><label style={ls}>Area</label><select value={f.area} onChange={e=>set('area',e.target.value)} style={fs}><option value="">Select area</option>{SPARE_USE_AREAS.map(a=><option key={a}>{a}</option>)}</select></div>
          <div><label style={ls}>Equipment / machine</label><input value={f.equipment} onChange={e=>set('equipment',e.target.value)} placeholder="e.g. Lehr fan 3 motor, MCC-2 feeder 5" style={fs}/></div>
          <div><label style={ls}>Purpose</label><select value={f.purpose} onChange={e=>set('purpose',e.target.value)} style={fs}><option value="">Select purpose</option>{SPARE_PURPOSES.map(a=><option key={a}>{a}</option>)}</select></div>
          <div><label style={ls}>Job / WO ref. (optional)</label><input value={f.jobRef} onChange={e=>set('jobRef',e.target.value)} placeholder="e.g. JOB-2026-145" style={fs}/></div>
          <div style={{ gridColumn:'1/-1' }}><label style={ls}>Remarks</label><input value={f.remarks} onChange={e=>set('remarks',e.target.value)} placeholder="e.g. old contactor burnt, replaced" style={fs}/></div>
        </div>
        <div style={{ padding:'14px 22px', borderTop:'1px solid #E5E7EB', display:'flex', justifyContent:'flex-end', gap:8 }}>
          {needsOk && <span style={{ marginRight:'auto', fontSize:11, color:'#A16207', alignSelf:'center' }}>Goes to the Manager / Deputy for approval; the stock is taken once approved.</span>}
          <button onClick={onClose} disabled={busy} style={{ padding:'8px 16px', border:'1px solid #E2E8F0', borderRadius:8, background:'white', fontSize:12, cursor:'pointer' }}>Cancel</button>
          <button onClick={submit} disabled={busy} style={{ padding:'8px 18px', border:'none', borderRadius:8, background:'linear-gradient(135deg,#F97316,#EA580C)', color:'white', fontSize:12, fontWeight:700, cursor:'pointer' }}>{busy ? 'Sending…' : needsOk ? `Send for approval (${qty || ''} ${item.unit})` : `Issue ${qty || ''} ${item.unit}`}</button>
        </div>
      </div>
    </div>
  );
}

/* ─── ADD / EDIT MODAL ──────────────────────────────────────────────────── */
function AddEditModal({ item, spares = [], onSave, onClose }: any) {
  // New item: the spare code is built as GT-<ELE|INST>-<category code>-<next 5-digit no.> once the category is chosen
  // (it can still be changed before saving). Editing keeps the existing code.
  const [auto, setAuto] = useState('');
  const [form, setForm] = useState<any>({ ...BLANK, ...(item ? {} : { discipline: 'ELE' }), ...(item || {}) });
  const codeTaken = (c: string) => !!c.trim() && spares.some((s:any) => s._id !== item?._id && String(s.spareCode||'').trim().toLowerCase() === c.trim().toLowerCase());

  function set(k: string, v: any) {
    setForm((f: any) => {
      const next  = { ...f, [k]: v };
      // discipline / category changed on a new item and the code is still the suggestion (or empty) → build the next code
      if ((k === 'discipline' || k === 'category') && !item && (!f.spareCode || f.spareCode === auto)) {
        const n = nextSpareCode(spares, next.discipline, next.category); setAuto(n); next.spareCode = n;
      }
      const stock = Number(k==='currentStock' ? v : f.currentStock) || 0;
      const price = Number(k==='unitPrice'    ? v : f.unitPrice)    || 0;
      next.totalValue = stock * price;
      return next;
    });
  }

  function submit(e: any) {
    e.preventDefault();
    if (!form.spareCode?.trim()) return alert('Spare Code is required');
    if (codeTaken(form.spareCode)) return alert(`Spare Code ${form.spareCode.trim()} is already used — enter another code`);
    if (!form.itemName?.trim())  return alert('Item Name is required');
    if (!form.category)          return alert('Select the category');
    // keep the issued / received history when editing: opening = current + issued − received
    const iss = Number(form.issuedQty) || 0, rec = Number(form.receivedQty) || 0;
    onSave({ ...form, openingStock: (Number(form.currentStock) || 0) + iss - rec, receivedQty: rec, issuedQty: iss });
  }

  const fieldStyle = { width:'100%', padding:'8px 10px', border:'1px solid #E2E8F0', borderRadius:8, fontSize:12, outline:'none', background:'white', color:'#374151', boxSizing:'border-box' as const };
  const labelStyle = { fontSize:12, color:'#374151', display:'block', marginBottom:5, fontWeight:500 as const };

  return (
    <div style={{ position:'fixed', inset:0, background:'rgba(0,0,0,0.45)', display:'flex', alignItems:'center', justifyContent:'center', zIndex:1000, padding:20, overflowY:'auto' }}>
      <div style={{ background:'white', borderRadius:16, width:'100%', maxWidth:680, boxShadow:'0 20px 60px rgba(0,0,0,0.15)', maxHeight:'92vh', display:'flex', flexDirection:'column' }}>
        <div style={{ padding:'18px 24px', borderBottom:'1px solid #E5E7EB', display:'flex', alignItems:'center', justifyContent:'space-between', flexShrink:0 }}>
          <div style={{ fontSize:15, fontWeight:700, color:'#111827' }}>{item ? 'Edit Spare Part' : 'Add New Spare Part'}</div>
          <button onClick={onClose} style={{ background:'none', border:'none', cursor:'pointer', color:'#64748b', padding:4 }}><X size={18}/></button>
        </div>
        <form onSubmit={submit} style={{ overflow:'auto', flex:1 }}>
          <div style={{ padding:'20px 24px', display:'grid', gridTemplateColumns:'1fr 1fr', gap:14 }}>

            <div>
              <label style={labelStyle}>Spare Code <span style={{color:'#EF4444'}}>*</span></label>
              <input data-spare-code value={form.spareCode||''} onChange={e=>set('spareCode',e.target.value)} placeholder="e.g. SP-E-001" style={{ ...fieldStyle, ...(codeTaken(form.spareCode||'') ? { borderColor:'#EF4444' } : {}) }}/>
              {codeTaken(form.spareCode||'')
                ? <div data-code-taken style={{ fontSize:10, color:'#DC2626', marginTop:4 }}>This code is already used by another spare</div>
                : !item && <div data-code-hint style={{ fontSize:10, color:'#64748B', marginTop:4 }}>{!auto ? 'Select Electrical / Instrumentation and the category — the code GT-ELE-CAB-00001 is filled in' : form.spareCode === auto ? 'Next number for this discipline & category. You can change it.' : <>Suggested: <span onClick={()=>set('spareCode', auto)} style={{ color:'#3B82F6', cursor:'pointer', fontWeight:600 }}>{auto}</span></>}</div>}
            </div>
            <div>
              <label style={labelStyle}>Item Name <span style={{color:'#EF4444'}}>*</span></label>
              <input value={form.itemName||''} onChange={e=>set('itemName',e.target.value)} placeholder="Spare part name" style={fieldStyle}/>
            </div>
            <div>
              <label style={labelStyle}>Electrical / Instrumentation</label>
              <select data-discipline value={form.discipline||''} onChange={e=>set('discipline',e.target.value)} style={fieldStyle}>
                {item && !form.discipline && <option value="">Not set</option>}
                {SPARE_DISCIPLINES.map(d=><option key={d.key} value={d.key}>{d.label} ({d.key})</option>)}
              </select>
            </div>
            <div>
              <label style={labelStyle}>Category</label>
              <select value={form.category||''} onChange={e=>set('category',e.target.value)} style={fieldStyle}>
                <option value="">Select category</option>
                {form.category && !SPARE_CATEGORIES.includes(form.category) && <option value={form.category}>{form.category} (old value)</option>}
                {SPARE_CATEGORIES.map(c=><option key={c}>{c}</option>)}
              </select>
            </div>
            <div>
              <label style={labelStyle}>Area</label>
              <select value={form.area||''} onChange={e=>set('area',e.target.value)} style={fieldStyle}>
                <option value="">Select area</option>
                {form.area && !SPARE_USE_AREAS.includes(form.area) && <option value={form.area}>{form.area} (old value)</option>}
                {SPARE_USE_AREAS.map(a=><option key={a}>{a}</option>)}
              </select>
            </div>
            <div>
              <label style={labelStyle}>Store Name</label>
              <select value={form.storeName||'Main Store'} onChange={e=>set('storeName',e.target.value)} style={fieldStyle}>
                {['Main Store','E&I Store','IT Store','Other Stores'].map(s=><option key={s} value={s}>{s}</option>)}
              </select>
              <div style={{ fontSize:10, color:'#6366F1', marginTop:4 }}>
                To mark as OEM Spare, select the store and enter "OEM Spare" in the PO Number field.
              </div>
            </div>
            <div>
              <label style={labelStyle}>Unit</label>
              <input value={form.unit||''} onChange={e=>set('unit',e.target.value)} placeholder="Nos / Set / Kg / Mtr..." style={fieldStyle}/>
            </div>
            <div>
              <label style={labelStyle}>Current Stock</label>
              <input type="number" min="0" value={form.currentStock||0} onChange={e=>set('currentStock',Number(e.target.value))} style={fieldStyle}/>
            </div>
            <div>
              <label style={labelStyle}>Minimum Stock <span style={{color:'#94A3B8',fontSize:10}}>(re-order level · 0 = no alert)</span></label>
              <input data-min-input type="number" min="0" value={form.minStock||0} onChange={e=>set('minStock',Math.max(0,Number(e.target.value)||0))} style={fieldStyle}/>
            </div>
            <div>
              <label style={labelStyle}>Unit Price (AED)</label>
              <input type="number" min="0" value={form.unitPrice||0} onChange={e=>set('unitPrice',Number(e.target.value))} style={fieldStyle}/>
            </div>
            <div>
              <label style={labelStyle}>PO Number</label>
              <input value={form.poNumber||''} onChange={e=>set('poNumber',e.target.value)} placeholder="e.g. PO-2026-001" style={fieldStyle}/>
            </div>

            <div style={{ gridColumn:'1/-1' }}>
              <label style={labelStyle}>Total Inventory Value (AED) <span style={{color:'#22C55E',fontSize:10}}>(auto = Current Stock × Unit Price)</span></label>
              <input value={`AED ${fmt(form.totalValue||0)}`} readOnly style={{...fieldStyle, background:'#F0FDF4', color:'#22C55E', fontWeight:700, fontSize:14}}/>
            </div>

          </div>
          <div style={{ padding:'16px 24px', borderTop:'1px solid #E5E7EB', display:'flex', gap:10, justifyContent:'flex-end', flexShrink:0 }}>
            <button type="button" onClick={onClose} style={{ padding:'9px 20px', background:'#F1F5F9', border:'1px solid #E2E8F0', borderRadius:8, color:'#374151', fontSize:13, cursor:'pointer' }}>Cancel</button>
            <button type="submit" style={{ padding:'9px 24px', background:'linear-gradient(135deg,#3B82F6,#6366F1)', borderRadius:8, color:'white', fontSize:13, border:'none', cursor:'pointer', fontWeight:600 }}>
              {item ? 'Save Changes' : 'Add Item'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

/* ─── IMPORT MODAL ──────────────────────────────────────────────────────── */
function ImportModal({ importRows, importing, importDone, onFileSelect, onConfirm, onDownloadTemplate, onClose, importRef }: any) {
  return (
    <div style={{ position:'fixed', inset:0, background:'rgba(0,0,0,0.45)', display:'flex', alignItems:'center', justifyContent:'center', zIndex:1000, padding:20, overflowY:'auto' }}>
      <div style={{ background:'white', borderRadius:16, width:'100%', maxWidth:820, boxShadow:'0 20px 60px rgba(0,0,0,0.15)', maxHeight:'92vh', display:'flex', flexDirection:'column' }}>
        <div style={{ padding:'18px 24px', borderBottom:'1px solid #E5E7EB', display:'flex', alignItems:'center', justifyContent:'space-between', flexShrink:0 }}>
          <div style={{ fontSize:15, fontWeight:700, color:'#111827' }}>Import Spare Parts from Excel</div>
          <button onClick={onClose} style={{ background:'none', border:'none', cursor:'pointer', color:'#64748b', padding:4 }}><X size={18}/></button>
        </div>

        <div style={{ padding:'20px 24px', overflow:'auto', flex:1, display:'flex', flexDirection:'column', gap:16 }}>
          {/* Step 1 */}
          <div style={{ padding:14, background:'#EFF6FF', border:'1px solid #BFDBFE', borderRadius:10 }}>
            <div style={{ fontSize:12, fontWeight:600, color:'#1E40AF', marginBottom:6 }}>Step 1 — Download Template</div>
            <div style={{ fontSize:12, color:'#374151', marginBottom:10 }}>
              Download the Excel template, fill your data. <strong>Matching Spare Codes</strong> will be updated; new codes will be added as new items.
            </div>
            <button onClick={onDownloadTemplate} style={{ display:'inline-flex', alignItems:'center', gap:6, padding:'7px 14px', background:'white', border:'1px solid #BFDBFE', borderRadius:8, color:'#1E40AF', fontSize:12, cursor:'pointer', fontWeight:500 }}>
              <Download size={13}/> Download Template (.xlsx)
            </button>
          </div>

          {/* Step 2 */}
          <div>
            <div style={{ fontSize:12, fontWeight:600, color:'#374151', marginBottom:8 }}>Step 2 — Upload Filled Excel File</div>
            <div style={{ display:'flex', gap:10, alignItems:'center', flexWrap:'wrap' }}>
              <input ref={importRef} type="file" accept=".xlsx,.xls" onChange={onFileSelect} style={{ display:'none' }}/>
              <button onClick={()=>importRef.current?.click()} style={{ display:'inline-flex', alignItems:'center', gap:6, padding:'10px 18px', background:'#F8FAFC', border:'2px dashed #CBD5E1', borderRadius:8, color:'#374151', fontSize:12, cursor:'pointer' }}>
                <Upload size={14}/> Choose Excel File
              </button>
              {importRows.length > 0 && (
                <span style={{ fontSize:12, color:'#22C55E', fontWeight:600, display:'flex', alignItems:'center', gap:4 }}>
                  <Check size={14}/> {importRows.length} rows loaded
                </span>
              )}
            </div>
          </div>

          {/* Preview */}
          {importRows.length > 0 && !importDone && (
            <div>
              <div style={{ fontSize:12, fontWeight:600, color:'#374151', marginBottom:8 }}>
                Preview — {Math.min(10, importRows.length)} of {importRows.length} rows
              </div>
              <div style={{ overflow:'auto', borderRadius:8, border:'1px solid #E5E7EB' }}>
                <table style={{ width:'100%', borderCollapse:'collapse', fontSize:11 }}>
                  <thead>
                    <tr style={{ background:'#F9FAFB' }}>
                      {['Spare Code','Item Name','Category','Area','Store','Unit','Current Stock','Unit Price','PO Number'].map(h=>(
                        <th key={h} style={{ padding:'8px 10px', textAlign:'left', color:'#374151', fontWeight:600, borderBottom:'1px solid #E5E7EB', whiteSpace:'nowrap' }}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {importRows.slice(0,10).map((r:any,i:number)=>(
                      <tr key={i} style={{ borderBottom:'1px solid #F3F4F6', background:i%2===0?'white':'#FAFAFA' }}>
                        <td style={{ padding:'7px 10px', color:'#3B82F6', fontFamily:'monospace', fontWeight:600 }}>{String(r['Spare Code']||'—')}</td>
                        <td style={{ padding:'7px 10px', color:'#111827' }}>{String(r['Item Name']||'—')}</td>
                        <td style={{ padding:'7px 10px', color:'#64748b' }}>{String(r['Category']||'—')}</td>
                        <td style={{ padding:'7px 10px', color:'#64748b' }}>{String(r['Area']||'—')}</td>
                        <td style={{ padding:'7px 10px', color:'#64748b' }}>{String(r['Store']||'—')}</td>
                        <td style={{ padding:'7px 10px', color:'#64748b' }}>{String(r['Unit']||'—')}</td>
                        <td style={{ padding:'7px 10px', textAlign:'right', color:'#374151' }}>{r['Current Stock']??'—'}</td>
                        <td style={{ padding:'7px 10px', textAlign:'right', color:'#374151' }}>AED {r['Unit Price']??'—'}</td>
                        <td style={{ padding:'7px 10px', color:'#6366F1', fontFamily:'monospace' }}>{String(r['PO Number']||'—')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Import Done */}
          {importDone && (
            <div style={{ padding:16, background:'#F0FDF4', border:'1px solid #BBF7D0', borderRadius:10 }}>
              <div style={{ fontSize:13, fontWeight:700, color:'#166534', marginBottom:12 }}>Import Complete!</div>
              <div style={{ display:'flex', gap:12, flexWrap:'wrap' }}>
                {[
                  { label:'New Items Added', value:importDone.added,   color:'#22C55E', bg:'#F0FDF4', brd:'#BBF7D0' },
                  { label:'Items Updated',   value:importDone.updated, color:'#3B82F6', bg:'#EFF6FF', brd:'#BFDBFE' },
                  { label:'Failed / Skipped',value:importDone.failed,  color:'#EF4444', bg:'#FFF5F5', brd:'#FECACA' },
                ].map(c=>(
                  <div key={c.label} style={{ textAlign:'center', padding:'12px 24px', background:c.bg, borderRadius:10, border:`1px solid ${c.brd}` }}>
                    <div style={{ fontSize:26, fontWeight:700, color:c.color }}>{c.value}</div>
                    <div style={{ fontSize:11, color:'#64748b' }}>{c.label}</div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        <div style={{ padding:'16px 24px', borderTop:'1px solid #E5E7EB', display:'flex', gap:10, justifyContent:'flex-end', flexShrink:0 }}>
          <button onClick={onClose} style={{ padding:'9px 20px', background:'#F1F5F9', border:'1px solid #E2E8F0', borderRadius:8, color:'#374151', fontSize:13, cursor:'pointer' }}>
            {importDone ? 'Close' : 'Cancel'}
          </button>
          {importRows.length > 0 && !importDone && (
            <button onClick={onConfirm} disabled={importing} style={{ padding:'9px 24px', background:'linear-gradient(135deg,#22C55E,#16A34A)', borderRadius:8, color:'white', fontSize:13, border:'none', cursor:importing?'not-allowed':'pointer', fontWeight:600, opacity:importing?0.7:1 }}>
              {importing ? `Importing ${importRows.length} rows...` : `Import ${importRows.length} Rows`}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/* ─── RECEIVE STOCK (purchase of the same spare) ─────────────────────────── */
function ReceiveModal({ item, onClose, onDone }: any) {
  const t = new Date(); const today = `${t.getFullYear()}-${String(t.getMonth()+1).padStart(2,'0')}-${String(t.getDate()).padStart(2,'0')}`;
  const [f, setF] = useState<any>({ qty:'', date:today, poNumber:'', supplier:item.supplier||'', unitPrice:String(item.unitPrice||0), remarks:'' });
  const [busy, setBusy] = useState(false);
  const set = (k:string, v:any) => setF((x:any)=>({ ...x, [k]:v }));
  const stock = Number(item.currentStock)||0, qty = Number(f.qty)||0, price = f.unitPrice==='' ? Number(item.unitPrice)||0 : Number(f.unitPrice)||0;
  const after = stock + qty;
  const avg = after > 0 ? (Math.max(0,stock)*(Number(item.unitPrice)||0) + qty*price) / after : price;
  const receipts = [...(item.receipts||[])].reverse();
  async function submit() {
    if (!(qty > 0)) return alert('Enter the quantity received');
    setBusy(true);
    const r = await fetch(`${API}/api/spare-parts/${item._id}/receive`, { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ ...f, qty }) });
    const d = await r.json().catch(()=>({}));
    setBusy(false);
    if (!r.ok) return alert(d.message || 'Could not save');
    onDone(d);
  }
  const fs = { width:'100%', padding:'8px 10px', border:'1px solid #E2E8F0', borderRadius:8, fontSize:12, outline:'none', background:'white', color:'#374151', boxSizing:'border-box' as const };
  const ls = { fontSize:11, color:'#475569', display:'block', marginBottom:4, fontWeight:600 as const };
  return (
    <div onClick={()=>!busy&&onClose()} style={{ position:'fixed', inset:0, background:'rgba(0,0,0,0.45)', display:'flex', alignItems:'center', justifyContent:'center', zIndex:1000, padding:16 }}>
      <div data-receive-modal onClick={e=>e.stopPropagation()} style={{ background:'white', borderRadius:16, width:'100%', maxWidth:620, maxHeight:'92vh', overflowY:'auto', boxShadow:'0 20px 60px rgba(0,0,0,0.15)' }}>
        <div style={{ padding:'16px 22px', borderBottom:'1px solid #E5E7EB', display:'flex', alignItems:'center', gap:10 }}>
          <PackagePlus size={18} color="#15803D"/>
          <div><div style={{ fontSize:15, fontWeight:800, color:'#111827' }}>Receive stock</div>
            <div style={{ fontSize:12, color:'#64748B' }}><span style={{ fontFamily:'monospace', color:'#3B82F6', fontWeight:700 }}>{item.spareCode}</span> · {item.itemName}</div></div>
          <button onClick={onClose} style={{ marginLeft:'auto', background:'none', border:'none', cursor:'pointer', color:'#64748b' }}><X size={18}/></button>
        </div>
        <div style={{ padding:'16px 22px', display:'grid', gridTemplateColumns:'repeat(auto-fit,minmax(150px,1fr))', gap:12 }}>
          <div style={{ gridColumn:'1/-1', display:'flex', gap:18, flexWrap:'wrap', padding:'10px 14px', background:'#F8FAFC', borderRadius:10, fontSize:12, color:'#475569' }}>
            <div>In stock<div style={{ fontSize:20, fontWeight:800, color:'#334155' }}>{stock} <span style={{ fontSize:11 }}>{item.unit}</span></div></div>
            <div>After receipt<div data-after style={{ fontSize:20, fontWeight:800, color:'#15803D' }}>{after}</div></div>
            <div>Unit price (avg)<div style={{ fontSize:20, fontWeight:800, color:'#334155' }}>AED {avg.toFixed(2)}</div></div>
            {Number(item.minStock) > 0 && <div>Minimum<div style={{ fontSize:20, fontWeight:800, color: after <= Number(item.minStock) ? '#DC2626' : '#334155' }}>{item.minStock}</div></div>}
          </div>
          {item.rfqNo && <div style={{ gridColumn:'1/-1', fontSize:11.5, color:'#4F46E5' }}>On {item.rfqNo}. The RFQ mark is cleared once the stock is above the minimum.</div>}
          <div><label style={ls}>Quantity received *</label><input data-recv-qty type="number" min={1} autoFocus value={f.qty} onChange={e=>set('qty',e.target.value)} style={fs}/></div>
          <div><label style={ls}>Received date</label><input type="date" max={today} value={f.date} onChange={e=>set('date',e.target.value)} style={fs}/></div>
          <div><label style={ls}>Unit price of this purchase (AED)</label><input data-recv-price type="number" min={0} step="0.01" value={f.unitPrice} onChange={e=>set('unitPrice',e.target.value)} style={fs}/></div>
          <div><label style={ls}>PO number</label><input data-recv-po value={f.poNumber} onChange={e=>set('poNumber',e.target.value)} placeholder="e.g. PO-2026-045" style={fs}/></div>
          <div><label style={ls}>Supplier</label><input value={f.supplier} onChange={e=>set('supplier',e.target.value)} style={fs}/></div>
          <div><label style={ls}>Remarks / DN no.</label><input value={f.remarks} onChange={e=>set('remarks',e.target.value)} style={fs}/></div>
        </div>
        {receipts.length > 0 && (
          <div style={{ padding:'0 22px 12px' }}>
            <div style={{ fontSize:12, fontWeight:800, color:'#334155', margin:'4px 0 6px' }}>Stock received earlier</div>
            <div style={{ border:'1px solid #E5E7EB', borderRadius:8, overflowX:'auto' }}>
              <table style={{ width:'100%', borderCollapse:'collapse', fontSize:11.5, minWidth:480 }}>
                <thead><tr style={{ background:'#F8FAFC' }}>{['Date','Qty','Price','PO / RFQ','Supplier','Stock','By'].map(h=><th key={h} style={{ padding:'6px 8px', textAlign:'left', color:'#64748B', fontWeight:700 }}>{h}</th>)}</tr></thead>
                <tbody>{receipts.map((r:any,i:number)=>(
                  <tr key={i} style={{ borderTop:'1px solid #F1F5F9' }}>
                    <td style={{ padding:'5px 8px', whiteSpace:'nowrap' }}>{r.date}</td><td style={{ padding:'5px 8px', fontWeight:700, color:'#15803D' }}>+{r.qty}</td>
                    <td style={{ padding:'5px 8px' }}>{r.unitPrice}</td><td style={{ padding:'5px 8px', fontFamily:'monospace' }}>{[r.poNumber, r.rfqNo].filter(Boolean).join(' · ') || '—'}</td>
                    <td style={{ padding:'5px 8px' }}>{r.supplier || '—'}</td><td style={{ padding:'5px 8px', whiteSpace:'nowrap' }}>{r.stockBefore} → {r.stockAfter}</td>
                    <td style={{ padding:'5px 8px', color:'#64748B' }}>{String(r.by||'').replace(/\s*\(.*\)$/,'')}</td>
                  </tr>))}</tbody>
              </table>
            </div>
          </div>)}
        <div style={{ padding:'12px 22px', borderTop:'1px solid #E5E7EB', display:'flex', justifyContent:'flex-end', gap:8 }}>
          <button onClick={onClose} disabled={busy} style={{ padding:'8px 16px', border:'1px solid #E2E8F0', borderRadius:8, background:'white', fontSize:12, cursor:'pointer' }}>Cancel</button>
          <button data-recv-save onClick={submit} disabled={busy} style={{ padding:'8px 18px', border:'none', borderRadius:8, background:'#16A34A', color:'white', fontSize:12, fontWeight:700, cursor:'pointer' }}>{busy ? 'Saving…' : `Add ${qty || ''} ${item.unit} to stock`}</button>
        </div>
      </div>
    </div>
  );
}

/* ─── RAISE ONE RFQ FOR SEVERAL MINIMUM-STOCK SPARES ─────────────────────── */
function SpareRfqModal({ items, user, onClose, onDone }: any) {
  const reorder = (s:any) => Math.max(1, 2*(Number(s.minStock)||0) - Math.max(0, Number(s.currentStock)||0));   // bring the stock back to twice the minimum
  const [g, setG] = useState<any>(() => ({
    subject: items.length === 1 ? `Supply of ${items[0].itemName}` : `Supply of E&I spares — minimum stock re-order (${items.length} items)`,
    requiredBy:'', estimatedBudget:'', purposeOfRFQ:'Spare stock re-order (minimum stock reached)', scopeOfWork:'Supply of spares to E&I store',
    contactPerson: user?.name || '', contactEmail: RFQ_DEFAULT_EMAIL, contactPhone: RFQ_DEFAULT_PHONE, vendors:'',
    lines: items.map((s:any) => ({ spareId:s._id, spareCode:s.spareCode, category:s.category||'', description:`${s.itemName}`, make:'', quantity:String(reorder(s)), unit:toRfqUnit(s.unit||'Nos'),
      criticalRemarks:`Spare code ${s.spareCode}${s.poNumber && !/oem/i.test(s.poNumber) ? ` · last PO ${s.poNumber}` : ''}`, stock:Number(s.currentStock)||0, min:Number(s.minStock)||0 })),
  }));
  const [busy, setBusy] = useState(false);
  const setLine = (i:number, k:string, v:any) => setG((x:any)=>({ ...x, lines: x.lines.map((l:any,j:number)=> j===i ? { ...l, [k]:v } : l) }));
  async function submit() {
    if (!g.subject.trim()) return alert('Enter the RFQ subject.');
    if (g.lines.some((l:any)=>!l.description.trim() || !(Number(l.quantity) > 0))) return alert('Every line needs an item description and quantity.');
    setBusy(true);
    const { lines, estimatedBudget, ...head } = g;
    const r = await fetch(`${API}/api/spare-parts/rfq`, { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ ids: lines.map((l:any)=>l.spareId),
      rfq: { ...head, estimatedBudget:Number(estimatedBudget)||0, from:RFQ_DEFAULT_FROM, submissionDeadline:RFQ_DEFAULT_DEADLINE,
        items: lines.map((l:any)=>({ category:l.category, description:l.description, make:l.make, quantity:Number(l.quantity), unit:l.unit, criticalRemarks:l.criticalRemarks })) } }) });
    const d = await r.json().catch(()=>({}));
    setBusy(false);
    if (!r.ok) return alert(d.message || 'Could not raise the RFQ');
    onDone({ rfqNo: d.rfq?.rfqNo, count: lines.length });
  }
  const fs = { width:'100%', padding:'7px 9px', border:'1px solid #E2E8F0', borderRadius:7, fontSize:12, outline:'none', background:'white', color:'#374151', boxSizing:'border-box' as const };
  const ls = { fontSize:11, color:'#475569', display:'block', marginBottom:3, fontWeight:600 as const };
  const field = (k:string, label:string, extra:any = {}) => <label style={extra.span ? { gridColumn:extra.span } : undefined}><span style={ls}>{label}</span><input type={extra.type||'text'} value={g[k]} onChange={e=>setG((x:any)=>({ ...x, [k]:e.target.value }))} placeholder={extra.ph||''} style={fs}/></label>;
  return (
    <div onClick={()=>!busy&&onClose()} style={{ position:'fixed', inset:0, background:'rgba(0,0,0,0.45)', display:'flex', alignItems:'center', justifyContent:'center', zIndex:1000, padding:16 }}>
      <div data-rfq-modal onClick={e=>e.stopPropagation()} style={{ background:'white', borderRadius:16, width:'100%', maxWidth:980, maxHeight:'92vh', overflowY:'auto', boxShadow:'0 20px 60px rgba(0,0,0,0.15)' }}>
        <div style={{ padding:'16px 22px', borderBottom:'1px solid #E5E7EB', display:'flex', alignItems:'center', gap:10 }}>
          <FileTextIcon size={18} color="#4F46E5"/>
          <div><div style={{ fontSize:15, fontWeight:800, color:'#111827' }}>Raise RFQ — minimum stock re-order</div>
            <div style={{ fontSize:12, color:'#64748B' }}>{items.length} spare{items.length>1?'s':''} in one RFQ · saved as <b>Draft</b> with the next RFQ number</div></div>
          <button onClick={onClose} style={{ marginLeft:'auto', background:'none', border:'none', cursor:'pointer', color:'#64748b' }}><X size={18}/></button>
        </div>
        <div style={{ padding:'14px 22px', display:'grid', gridTemplateColumns:'repeat(auto-fit,minmax(200px,1fr))', gap:10 }}>
          {field('subject','Subject *',{ span:'1 / -1' })}
          {field('requiredBy','Required by',{ type:'date' })}
          {field('estimatedBudget','Est. budget (AED)',{ type:'number', ph:'optional' })}
          {field('purposeOfRFQ','Purpose of the RFQ')}
          {field('scopeOfWork','Scope of work')}
          {field('contactPerson','Contact person')}
          {field('contactEmail','Email')}
          {field('contactPhone','Phone')}
          {field('vendors','Vendor(s) to send RFQ',{ ph:'optional' })}
        </div>
        <div style={{ padding:'0 22px 12px' }}>
          <div style={{ fontSize:12, fontWeight:800, color:'#DC2626', marginBottom:6 }}>Items ({g.lines.length}) — quantity suggested to bring the stock back to twice the minimum</div>
          <div style={{ border:'1px solid #E2E8F0', borderRadius:8, overflowX:'auto' }}>
            <table style={{ width:'100%', borderCollapse:'collapse', fontSize:12, minWidth:820 }}>
              <thead><tr style={{ background:'#F1F5F9' }}>{['Sl.','Spare code','Item description','Make','Stock / Min','Qty','Unit','Remarks'].map(h=><th key={h} style={{ padding:'7px 6px', textAlign:'left', fontSize:11, color:'#475569', fontWeight:700 }}>{h}</th>)}</tr></thead>
              <tbody>{g.lines.map((l:any,i:number)=>(
                <tr key={l.spareId} style={{ borderTop:'1px solid #F1F5F9' }}>
                  <td style={{ padding:'4px 6px', color:'#64748B', width:28 }}>{i+1}</td>
                  <td style={{ padding:'4px 6px', fontFamily:'monospace', color:'#3B82F6', fontWeight:700, whiteSpace:'nowrap', fontSize:11 }}>{l.spareCode}</td>
                  <td style={{ padding:3 }}><input style={fs} value={l.description} onChange={e=>setLine(i,'description',e.target.value)}/></td>
                  <td style={{ padding:3, width:110 }}><input style={fs} value={l.make} onChange={e=>setLine(i,'make',e.target.value)}/></td>
                  <td style={{ padding:'4px 6px', whiteSpace:'nowrap', color:'#DC2626', fontWeight:700 }}>{l.stock} / {l.min}</td>
                  <td style={{ padding:3, width:70 }}><input data-rfq-qty type="number" min={1} style={fs} value={l.quantity} onChange={e=>setLine(i,'quantity',e.target.value)}/></td>
                  <td style={{ padding:3, width:70 }}><input style={fs} value={l.unit} onChange={e=>setLine(i,'unit',e.target.value)}/></td>
                  <td style={{ padding:3, minWidth:170 }}><input style={fs} value={l.criticalRemarks} onChange={e=>setLine(i,'criticalRemarks',e.target.value)}/></td>
                </tr>))}</tbody>
            </table>
          </div>
        </div>
        <div style={{ padding:'12px 22px', borderTop:'1px solid #E5E7EB', display:'flex', justifyContent:'flex-end', gap:8 }}>
          <button onClick={onClose} disabled={busy} style={{ padding:'8px 16px', border:'1px solid #E2E8F0', borderRadius:8, background:'white', fontSize:12, cursor:'pointer' }}>Cancel</button>
          <button data-rfq-save onClick={submit} disabled={busy} style={{ padding:'8px 18px', border:'none', borderRadius:8, background:'#4F46E5', color:'white', fontSize:12, fontWeight:700, cursor:'pointer' }}>{busy ? 'Raising…' : 'Raise RFQ'}</button>
        </div>
      </div>
    </div>
  );
}

/* ─── VIEW: details + full history of one spare ─────────────────────────── */
function SpareViewModal({ item, canWrite, onClose, onIssue, onReceive, onEdit, onOpenSlip }: any) {
  const [slips, setSlips] = useState<any[]|null>(null);
  const [tab, setTab] = useState<'all'|'in'|'out'>('all');
  useEffect(() => { (async () => {
    try { const r = await fetch(`${API}/api/spare-issues?spareId=${encodeURIComponent(item._id)}`); setSlips(r.ok ? await r.json() : []); } catch { setSlips([]); }
  })(); }, [item._id]);
  const nm = (x:any) => String(x||'').replace(/\s*\(.*\)$/, '');
  const d = (x:any) => { if (!x) return ''; const t = new Date(String(x).length === 10 ? x + 'T00:00:00' : x); return isNaN(t.getTime()) ? String(x) : t.toLocaleDateString('en-GB', { day:'2-digit', month:'short', year:'2-digit' }); };
  // One movement list: receipts (in), issue slips (out) and returns (in)
  const moves: any[] = [];
  for (const r of item.receipts || []) moves.push({ kind:'in', date:r.date || String(r.at||'').slice(0,10), at:r.at, qty:+r.qty, what:'Received', ref:[r.poNumber, r.rfqNo].filter(Boolean).join(' · '), who:nm(r.by), note:[r.supplier, r.unitPrice ? `AED ${r.unitPrice}/${item.unit}` : '', r.remarks].filter(Boolean).join(' · '), stock:`${r.stockBefore} → ${r.stockAfter}` });
  for (const s of slips || []) {
    const counted = ['Issued','Partly returned','Returned'].includes(s.status);
    moves.push({ kind: counted ? 'out' : 'req', date:s.issueDate, at:s.createdAt, qty: counted ? -s.quantity : 0, what: counted ? 'Issued' : s.status, ref:s.slipNo, slip:s.slipNo, who:nm(s.issuedBy),
      note:[`for ${s.issuedToName}`, s.area, s.equipment, s.purpose, s.status === 'Rejected' && s.rejectReason, s.status === 'Cancelled' && s.cancelReason].filter(Boolean).join(' · '), stock: counted ? `${s.stockBefore} → ${s.stockAfter}` : `${s.quantity} ${item.unit} asked` });
    for (const r of s.returns || []) moves.push({ kind:'in', date:r.date, at:r.at, qty:+r.qty, what:'Returned', ref:s.slipNo, slip:s.slipNo, who:nm(r.by), note:r.remarks || '', stock:'' });
  }
  moves.sort((a,b) => String(b.date||'').localeCompare(String(a.date||'')) || String(b.at||'').localeCompare(String(a.at||'')));
  const shown = moves.filter(m => tab === 'all' || (tab === 'in' ? m.kind === 'in' : m.kind !== 'in'));
  const tot = { in: (item.receipts||[]).reduce((a:number,r:any)=>a+(+r.qty||0),0), out: (slips||[]).filter(s=>['Issued','Partly returned','Returned'].includes(s.status)).reduce((a:number,s:any)=>a+s.quantity-(s.returnedQty||0),0),
    pending: (slips||[]).filter(s=>s.status==='Pending approval').reduce((a:number,s:any)=>a+s.quantity,0) };
  const low = Number(item.minStock) > 0 && (Number(item.currentStock)||0) <= Number(item.minStock);
  const F = ({ l, v, mono }: any) => <div style={{ minWidth:0 }}><div style={{ fontSize:10.5, color:'#94A3B8', fontWeight:600, textTransform:'uppercase', letterSpacing:.3 }}>{l}</div><div style={{ fontSize:13, color:'#1E293B', fontWeight:600, fontFamily:mono?'monospace':undefined, overflowWrap:'anywhere' }}>{v === '' || v == null ? '—' : v}</div></div>;
  const btn = (bg:string, bd:string, c:string) => ({ padding:'6px 12px', background:bg, border:`1px solid ${bd}`, borderRadius:7, color:c, fontSize:12, cursor:'pointer', fontWeight:700, display:'flex', alignItems:'center', gap:5 });
  return (
    <div onClick={onClose} style={{ position:'fixed', inset:0, background:'rgba(0,0,0,0.45)', display:'flex', alignItems:'center', justifyContent:'center', zIndex:1000, padding:12 }}>
      <div data-view-modal onClick={e=>e.stopPropagation()} style={{ background:'white', borderRadius:16, width:'100%', maxWidth:960, maxHeight:'94vh', overflowY:'auto', boxShadow:'0 20px 60px rgba(0,0,0,0.15)' }}>
        <div style={{ padding:'16px 22px', borderBottom:'1px solid #E5E7EB', display:'flex', alignItems:'flex-start', gap:12, position:'sticky', top:0, background:'white', zIndex:1, flexWrap:'wrap' }}>
          <div style={{ minWidth:0, flex:'1 1 260px' }}>
            <div style={{ fontFamily:'monospace', fontSize:13, fontWeight:800, color:'#3B82F6' }}>{item.spareCode}{(item.oldCodes||[]).length > 0 && <span style={{ fontSize:11, color:'#94A3B8', fontWeight:500 }}> · was {item.oldCodes.join(', ')}</span>}</div>
            <div style={{ fontSize:17, fontWeight:800, color:'#111827' }}>{item.itemName}</div>
            <div style={{ fontSize:12, color:'#64748B' }}>{item.category}{item.discipline ? ` · ${item.discipline === 'INST' ? 'Instrumentation' : 'Electrical'}` : ''} · {item.storeName}{item.area ? ` · ${item.area}` : ''}</div>
          </div>
          <div style={{ display:'flex', gap:6, flexWrap:'wrap' }}>
            {canWrite && (item.currentStock||0) > 0 && <button onClick={()=>onIssue(item)} style={btn('#FFF7ED','#FED7AA','#C2410C')}>Issue</button>}
            {canWrite && <button onClick={()=>onReceive(item)} style={btn('#F0FDF4','#BBF7D0','#15803D')}><PackagePlus size={13}/> Receive</button>}
            {canWrite && <button onClick={()=>onEdit(item)} style={btn('#EFF6FF','#BFDBFE','#1D4ED8')}><Edit2 size={12}/> Edit</button>}
            <button onClick={onClose} style={{ background:'none', border:'none', cursor:'pointer', color:'#64748b' }}><X size={18}/></button>
          </div>
        </div>
        <div style={{ padding:'14px 22px', display:'grid', gridTemplateColumns:'repeat(auto-fit,minmax(120px,1fr))', gap:10 }}>
          {[['Current stock', `${item.currentStock||0} ${item.unit}`, low ? '#DC2626' : '#16A34A'], ['Minimum stock', Number(item.minStock) > 0 ? `${item.minStock} ${item.unit}` : 'not set', low ? '#DC2626' : '#475569'],
            ['Unit price', `AED ${(item.unitPrice||0).toLocaleString('en-AE')}`, '#334155'], ['Stock value', `AED ${(item.totalValue||0).toLocaleString('en-AE')}`, '#16A34A'],
            ['Received (total)', `${tot.in} ${item.unit}`, '#15803D'], ['Consumed (net)', slips ? `${tot.out} ${item.unit}` : '…', '#C2410C'], ['Waiting approval', slips ? `${tot.pending} ${item.unit}` : '…', tot.pending ? '#A16207' : '#94A3B8']]
            .map(([l,v,c]) => <div key={l} style={{ background:'#F8FAFC', border:'1px solid #EEF2F7', borderRadius:10, padding:'8px 12px' }}><div style={{ fontSize:10.5, color:'#64748B', fontWeight:600 }}>{l}</div><div style={{ fontSize:16, fontWeight:800, color:c }}>{v}</div></div>)}
        </div>
        {(low || item.rfqNo) && <div style={{ margin:'0 22px 10px', padding:'8px 12px', borderRadius:8, fontSize:12, background:item.rfqNo ? '#EEF2FF' : '#FEF2F2', color:item.rfqNo ? '#3730A3' : '#B91C1C', fontWeight:600 }}>
          {item.rfqNo ? `On ${item.rfqNo} (raised ${d(item.rfqAt)}) — waiting for the purchase.` : `Minimum stock reached — re-order (raise an RFQ from the "Below minimum stock" list).`}</div>}
        <div style={{ padding:'4px 22px 12px', display:'grid', gridTemplateColumns:'repeat(auto-fit,minmax(150px,1fr))', gap:12 }}>
          <F l="Spare code" v={item.spareCode} mono/><F l="Category" v={item.category}/><F l="Discipline" v={item.discipline === 'INST' ? 'Instrumentation' : item.discipline === 'ELE' ? 'Electrical' : ''}/>
          <F l="Store" v={item.storeName}/><F l="Area" v={item.area}/><F l="Unit" v={item.unit}/><F l="Location / rack" v={item.location}/>
          <F l="Latest PO" v={item.poNumber} mono/><F l="Supplier" v={item.supplier}/><F l="Opening stock" v={item.openingStock}/><F l="Added on" v={d(item.createdAt)}/><F l="Last updated" v={d(item.updatedAt)}/>
          {item.remarks && <div style={{ gridColumn:'1/-1' }}><F l="Remarks" v={item.remarks}/></div>}
        </div>
        <div style={{ padding:'6px 22px 18px' }}>
          <div style={{ display:'flex', alignItems:'center', gap:8, marginBottom:8, flexWrap:'wrap' }}>
            <div style={{ fontSize:13, fontWeight:800, color:'#1E293B' }}>Stock history</div>
            <div style={{ display:'flex', gap:3, background:'#F1F5F9', padding:3, borderRadius:8 }}>
              {([['all','All'],['in','Received / returned'],['out','Issued / requests']] as const).map(([k,l]) => <button key={k} data-hist={k} onClick={()=>setTab(k)} style={{ padding:'4px 10px', borderRadius:6, border:'none', cursor:'pointer', fontSize:11.5, fontWeight:700, background:tab===k?'#fff':'transparent', color:tab===k?'#1E293B':'#64748B' }}>{l}</button>)}
            </div>
            <span style={{ fontSize:11, color:'#94A3B8' }}>{slips ? `${shown.length} entries` : 'Loading…'}</span>
          </div>
          <div style={{ border:'1px solid #E5E7EB', borderRadius:10, overflowX:'auto' }}>
            <table style={{ width:'100%', borderCollapse:'collapse', fontSize:12, minWidth:700 }}>
              <thead><tr style={{ background:'#F8FAFC' }}>{['Date','Movement','Qty','Reference','Details','Stock','By'].map(h=><th key={h} style={{ padding:'7px 9px', textAlign:'left', color:'#64748B', fontWeight:700, fontSize:11 }}>{h}</th>)}</tr></thead>
              <tbody>
                {shown.map((m,i) => (
                  <tr key={i} data-move={m.kind} style={{ borderTop:'1px solid #F1F5F9', background: m.kind === 'req' ? '#FEFCE8' : undefined }}>
                    <td style={{ padding:'6px 9px', whiteSpace:'nowrap' }}>{d(m.date)}</td>
                    <td style={{ padding:'6px 9px', fontWeight:700, color: m.kind === 'in' ? '#15803D' : m.kind === 'out' ? '#C2410C' : '#A16207', whiteSpace:'nowrap' }}>{m.what}</td>
                    <td style={{ padding:'6px 9px', fontWeight:800, color: m.qty > 0 ? '#15803D' : m.qty < 0 ? '#C2410C' : '#94A3B8' }}>{m.qty > 0 ? `+${m.qty}` : m.qty < 0 ? m.qty : '—'}</td>
                    <td style={{ padding:'6px 9px', fontFamily:'monospace', whiteSpace:'nowrap' }}>{m.slip ? <span onClick={()=>onOpenSlip(m.slip)} style={{ color:'#2563EB', cursor:'pointer' }}>{m.ref}</span> : (m.ref || '—')}</td>
                    <td style={{ padding:'6px 9px', color:'#475569' }}>{m.note}</td>
                    <td style={{ padding:'6px 9px', whiteSpace:'nowrap', color:'#64748B' }}>{m.stock}</td>
                    <td style={{ padding:'6px 9px', whiteSpace:'nowrap', color:'#64748B' }}>{m.who}</td>
                  </tr>))}
                {slips && shown.length === 0 && <tr><td colSpan={7} style={{ padding:18, textAlign:'center', color:'#94A3B8' }}>No movements recorded yet{item.openingStock ? ` — opening stock ${item.openingStock} ${item.unit}` : ''}.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ─── CONVERT OLD CODES TO THE GT STANDARD (Manager / Deputy) ───────────── */
function RecodeModal({ spares, onClose, onDone }: any) {
  const old = spares.filter((s:any) => !STANDARD_SPARE_CODE.test(String(s.spareCode||'')))
    .sort((a:any,b:any) => String(a.category||'').localeCompare(String(b.category||'')) || String(a.itemName||'').localeCompare(String(b.itemName||'')));
  const [disc, setDisc] = useState<Record<string,string>>(() => Object.fromEntries(old.map((s:any) => [s._id, guessDiscipline(s)])));
  const [on, setOn] = useState<Record<string,boolean>>(() => Object.fromEntries(old.map((s:any) => [s._id, SPARE_CATEGORIES.includes(s.category)])));
  const [q, setQ] = useState(''); const [busy, setBusy] = useState(false);
  const ok = (s:any) => SPARE_CATEGORIES.includes(s.category);
  const picked = old.filter((s:any) => ok(s) && on[s._id]);
  const preview = previewCodes(spares, picked.map((s:any) => ({ id:s._id, discipline:disc[s._id], category:s.category })));
  const t = q.trim().toLowerCase();
  const rows = old.filter((s:any) => !t || `${s.spareCode} ${s.itemName} ${s.category}`.toLowerCase().includes(t));
  const bad = old.filter((s:any) => !ok(s)).length;
  async function submit() {
    if (!picked.length) return alert('Tick at least one spare.');
    if (!confirm(`Convert ${picked.length} spare code${picked.length>1?'s':''} to the GT standard? The old codes are kept on each spare and stay searchable; issue slips get the new code.`)) return;
    setBusy(true);
    const r = await fetch(`${API}/api/spare-parts/recode`, { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ changes: picked.map((s:any) => ({ id:s._id, discipline:disc[s._id] })) }) });
    const d = await r.json().catch(()=>({}));
    setBusy(false);
    if (!r.ok) return alert(d.message || 'Could not convert');
    onDone(d.updated || 0);
  }
  const setAll = (v:string) => setDisc(x => ({ ...x, ...Object.fromEntries(rows.map((s:any) => [s._id, v])) }));
  const sel = { padding:'4px 6px', border:'1px solid #CBD5E1', borderRadius:6, fontSize:12, background:'white' };
  return (
    <div onClick={()=>!busy&&onClose()} style={{ position:'fixed', inset:0, background:'rgba(0,0,0,0.45)', display:'flex', alignItems:'center', justifyContent:'center', zIndex:1000, padding:12 }}>
      <div data-recode-modal onClick={e=>e.stopPropagation()} style={{ background:'white', borderRadius:16, width:'100%', maxWidth:1000, maxHeight:'94vh', display:'flex', flexDirection:'column', boxShadow:'0 20px 60px rgba(0,0,0,0.15)' }}>
        <div style={{ padding:'16px 22px', borderBottom:'1px solid #E5E7EB', display:'flex', alignItems:'center', gap:10 }}>
          <Hash size={18} color="#1D4ED8"/>
          <div><div style={{ fontSize:15, fontWeight:800, color:'#111827' }}>Convert spare codes to the standard</div>
            <div style={{ fontSize:12, color:'#64748B' }}>GT-<b>ELE / INST</b>-<b>category</b>-<b>00001</b> · numbered per discipline + category after the codes already in use · old code kept for search and reference</div></div>
          <button onClick={onClose} style={{ marginLeft:'auto', background:'none', border:'none', cursor:'pointer', color:'#64748b' }}><X size={18}/></button>
        </div>
        <div style={{ padding:'10px 22px', display:'flex', gap:8, alignItems:'center', flexWrap:'wrap', borderBottom:'1px solid #F1F5F9' }}>
          <input value={q} onChange={e=>setQ(e.target.value)} placeholder="Search code, item, category…" style={{ ...sel, padding:'7px 10px', minWidth:220, flex:'1 1 220px' }}/>
          <span style={{ fontSize:12, color:'#475569' }}>Set shown rows to:</span>
          <button onClick={()=>setAll('ELE')} style={{ ...sel, cursor:'pointer', fontWeight:700 }}>Electrical</button>
          <button onClick={()=>setAll('INST')} style={{ ...sel, cursor:'pointer', fontWeight:700 }}>Instrumentation</button>
        </div>
        {bad > 0 && <div style={{ margin:'8px 22px 0', padding:'7px 10px', borderRadius:8, background:'#FFFBEB', color:'#92400E', fontSize:12 }}>{bad} spare{bad>1?'s':''} cannot be converted yet: the category is not a standard one. Use “Review &amp; update” for the categories first.</div>}
        <div style={{ overflow:'auto', flex:1, padding:'8px 22px' }}>
          <table style={{ width:'100%', borderCollapse:'collapse', fontSize:12, minWidth:760 }}>
            <thead><tr style={{ background:'#F8FAFC', position:'sticky', top:0 }}>
              <th style={{ padding:'7px 6px', width:28 }}><input type="checkbox" checked={rows.filter(ok).every((s:any)=>on[s._id])} onChange={e=>setOn(x => ({ ...x, ...Object.fromEntries(rows.filter(ok).map((s:any)=>[s._id, e.target.checked])) }))}/></th>
              {['Old code','Item','Category','Discipline','New code'].map(h=><th key={h} style={{ padding:'7px 6px', textAlign:'left', color:'#64748B', fontWeight:700, fontSize:11 }}>{h}</th>)}
            </tr></thead>
            <tbody>{rows.map((s:any) => (
              <tr key={s._id} data-recode-row={s.spareCode} style={{ borderTop:'1px solid #F1F5F9', opacity: ok(s) ? 1 : .5 }}>
                <td style={{ padding:'5px 6px' }}><input type="checkbox" disabled={!ok(s)} checked={!!on[s._id] && ok(s)} onChange={e=>setOn(x=>({ ...x, [s._id]: e.target.checked }))}/></td>
                <td style={{ padding:'5px 6px', fontFamily:'monospace', color:'#64748B' }}>{s.spareCode}</td>
                <td style={{ padding:'5px 6px', color:'#1E293B', fontWeight:600 }}>{s.itemName}</td>
                <td style={{ padding:'5px 6px', color: ok(s) ? '#475569' : '#B45309' }}>{s.category || '—'}</td>
                <td style={{ padding:'5px 6px' }}><select data-recode-disc value={disc[s._id]} onChange={e=>setDisc(x=>({ ...x, [s._id]: e.target.value }))} style={sel}><option value="ELE">Electrical</option><option value="INST">Instrumentation</option></select></td>
                <td data-new-code style={{ padding:'5px 6px', fontFamily:'monospace', fontWeight:800, color:'#1D4ED8' }}>{preview[s._id] || (ok(s) ? '—' : 'review category')}</td>
              </tr>))}</tbody>
          </table>
        </div>
        <div style={{ padding:'12px 22px', borderTop:'1px solid #E5E7EB', display:'flex', alignItems:'center', gap:8, flexWrap:'wrap' }}>
          <span style={{ fontSize:12, color:'#64748B' }}>{picked.length} of {old.length} selected</span>
          <button onClick={onClose} disabled={busy} style={{ marginLeft:'auto', padding:'8px 16px', border:'1px solid #E2E8F0', borderRadius:8, background:'white', fontSize:12, cursor:'pointer' }}>Cancel</button>
          <button data-recode-save onClick={submit} disabled={busy || !picked.length} style={{ padding:'8px 18px', border:'none', borderRadius:8, background:picked.length?'#1D4ED8':'#93C5FD', color:'white', fontSize:12, fontWeight:700, cursor:'pointer' }}>{busy ? 'Converting…' : `Convert ${picked.length} code${picked.length===1?'':'s'}`}</button>
        </div>
      </div>
    </div>
  );
}
