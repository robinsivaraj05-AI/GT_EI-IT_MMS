import { useState, useEffect, useContext } from 'react';
import { Outlet, Navigate, useNavigate, useLocation } from 'react-router-dom';
import { canSeePage } from '../../config/access';
import { roleForPage } from '../../config/modules';
import { AuthContext } from '../../context/AuthContext';
import Sidebar from './Sidebar';
import ErrorBoundary from '../ErrorBoundary';
import Header from './Header';
import { useAuth } from '../../context/AuthContext';
import { useIsMobile } from '../../hooks/useIsMobile';

export default function Layout() {
  const { isAuthenticated, loading, user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const isMobile = useIsMobile();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  // Close mobile sidebar on every route change
  useEffect(() => { setMobileSidebarOpen(false); }, [location.pathname]);

  if (loading) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100vh', background: '#F0F4F8' }}>
        <div style={{ textAlign: 'center' }}>
          <div style={{
            width: 52, height: 52, borderRadius: 14,
            background: 'linear-gradient(135deg, #1E40AF, #3B82F6)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontSize: 26, margin: '0 auto 16px',
            boxShadow: '0 8px 24px rgba(59,130,246,0.3)',
          }}>⚡</div>
          <div style={{ color: '#6B7280', fontSize: 14, fontWeight: 500 }}>Loading MMS...</div>
        </div>
      </div>
    );
  }

  if (!isAuthenticated) return <Navigate to="/login" replace />;

  return (
    <div style={{ display: 'flex', height: '100vh', overflow: 'hidden', background: '#F0F4F8' }}>

      {/* Mobile backdrop — tap to close sidebar */}
      {isMobile && mobileSidebarOpen && (
        <div
          onClick={() => setMobileSidebarOpen(false)}
          style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', zIndex: 39, touchAction: 'none' }}
        />
      )}

      <Sidebar
        collapsed={isMobile ? false : sidebarCollapsed}
        onToggle={isMobile ? () => setMobileSidebarOpen(false) : () => setSidebarCollapsed(p => !p)}
        isMobile={isMobile}
        mobileOpen={mobileSidebarOpen}
      />

      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden', minWidth: 0 }}>
        <Header
          onMobileMenuToggle={() => setMobileSidebarOpen(p => !p)}
          isMobile={isMobile}
        />
        {user?.mustChangePassword && (
          <div role="status" style={{ display:'flex', alignItems:'center', gap:10, padding:'8px 16px', background:'#fef3c7', borderBottom:'1px solid #fde68a', color:'#92400e', fontSize:12, flexShrink: 0 }}>
            <span>🔒 You are using an initial password. Please change it.</span>
            <button onClick={() => navigate('/settings', { state: { tab: 'security' } })}
              style={{ marginLeft:'auto', padding:'4px 10px', borderRadius:6, border:'1px solid #d97706', background:'#fff', color:'#92400e', fontWeight:600, fontSize:11, cursor:'pointer', whiteSpace:'nowrap' }}>
              Change password
            </button>
          </div>
        )}
        <main style={{
          flex: 1,
          overflowY: 'auto',
          overflowX: 'hidden',
          padding: isMobile ? '12px' : '20px 24px',
          background: '#F0F4F8',
        }}>
          {canSeePage(user?.role, location.pathname) ? <ErrorBoundary key={location.pathname} where={location.pathname}><PageRole path={location.pathname}><Outlet /></PageRole></ErrorBoundary> : (
            <div className="glass-card" style={{ maxWidth: 520, margin: '40px auto', padding: isMobile ? 20 : 32, textAlign: 'center' }}>
              <div style={{ fontSize: 34, marginBottom: 8 }}>🔒</div>
              <div style={{ fontSize: 15, fontWeight: 700, color: '#1e293b', marginBottom: 6 }}>Not available for your role</div>
              <div style={{ fontSize: 13, color: '#64748b', marginBottom: 18 }}>Ask your manager if you need access.</div>
              <button className="btn-primary" onClick={() => navigate('/dashboard')} style={{ fontSize: 13 }}>Go to Dashboard</button>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}

// Inside a page, the login works with the role that matches its module access (set by the Super Admin):
// e.g. an Engineer given Edit on Employees gets the editing screens there; a login limited to Read gets view-only screens.
function PageRole({ path, children }: { path: string; children: React.ReactNode }) {
  const ctx = useContext(AuthContext);
  if (!ctx?.user) return <>{children}</>;
  const role = roleForPage(ctx.user.role, path);
  if (role === ctx.user.role) return <>{children}</>;
  return <AuthContext.Provider value={{ ...ctx, user: { ...ctx.user, role: role!, baseRole: ctx.user.baseRole || ctx.user.role } }}>{children}</AuthContext.Provider>;   // baseRole: the login's own role
}
