import ErrorBoundary from './components/ErrorBoundary';
import OfflineBanner from './components/OfflineBanner';
import { lockLeftMs, recordFail, recordOk } from './lib/loginGuard';
import { cacheClearKeepOutbox } from './lib/offlineCache';
const HelpModule = lazy(() => import('./modules/HelpModule'));
import { lazy, Suspense, useEffect, useRef, useState, type FormEvent } from 'react';
import { verifyPassword, hashPassword, isHashed } from './lib/password';
import { getSettings, loadSettings } from './lib/settings';
const SettingsModule = lazy(() => import('./modules/SettingsModule'));
import { supabase, POMMYS_LOGO_URL, errMsg } from './lib/supabase';
import { authSignIn, authSignOut } from './lib/authBridge';
import { LOGIN_TABS, MENU_ITEMS, ADMIN_ONLY_MENUS, MENU_GROUP, GROUP_TITLE, type MenuGroup, type MenuKey, type UserRole } from './lib/constants';
import { getEffectiveMenus, normalizeRole } from './lib/helpers';
import { ToastHost, LangSwitch, notify, styles } from './components/ui';
import DashboardHome from './modules/DashboardHome';
const GRNModule = lazy(() => import('./modules/GRNModule'));
const CuttingModule = lazy(() => import('./modules/CuttingModule'));
const ProductionModule = lazy(() => import('./modules/ProductionModule'));
const TradingModule = lazy(() => import('./modules/TradingModule'));
const StoreRoomModule = lazy(() => import('./modules/StoreRoomModule'));
const ReadyStockModule = lazy(() => import('./modules/ReadyStockModule'));
const CatalogModule = lazy(() => import('./modules/CatalogModule'));
import { useLang, setLang, tr } from './lib/i18n';
const CatalogPhotosModule = lazy(() => import('./modules/CatalogPhotosModule'));
const NetPositionModule = lazy(() => import('./modules/NetPositionModule'));
const CostingModule = lazy(() => import('./modules/CostingModule'));
const TailorModule = lazy(() => import('./modules/TailorModule'));
const ReportsModule = lazy(() => import('./modules/ReportsModule'));
const SecurityModule = lazy(() => import('./modules/SecurityModule'));
const RecordsModule = lazy(() => import('./modules/RecordsModule'));
const ApprovalsModule = lazy(() => import('./modules/ApprovalsModule'));
import { setAuditUser, logAction } from './lib/audit';
const AnalysisModule = lazy(() => import('./modules/AnalysisModule'));
import { pendingCount } from './lib/approvals';
const YearClosingModule = lazy(() => import('./modules/YearClosingModule'));
const OrdersModule = lazy(() => import('./modules/OrdersModule'));
const OrderReports = lazy(() => import('./modules/OrderReports'));
const StockPlanner = lazy(() => import('./modules/StockPlanner'));
const MastersModule = lazy(() => import('./modules/MastersModule'));
const DataFixModule = lazy(() => import('./modules/DataFixModule'));
const OrderEntryModule = lazy(() => import('./modules/OrderEntryModule'));
import { withShowroom } from './lib/showroomUsers';
import PublicCatalog, { isPublicCatalogUrl } from './modules/PublicCatalog';

const SESSION_KEY = 'pommys_session_user_id';
const ACTIVE_KEY = 'pommys_last_active';
const ADMIN_DEVICE_KEY = 'pommys_admin_device';
const IDLE_LIMIT_MS = () => getSettings().idleHours * 60 * 60 * 1000; // no click / key press for this long → login again (Admin Settings)
const TEMP_IDLE_LIMIT_MS = () => getSettings().tempIdleMinutes * 60 * 1000; // Admin on a computer that is not "my Admin computer"
const lastActive = (): number => { try { return Number(window.localStorage.getItem(ACTIVE_KEY)) || 0; } catch { return 0; } };
const touchActive = () => { try { window.localStorage.setItem(ACTIVE_KEY, String(Date.now())); } catch { /* ignore */ } };

/** the Admin's own computer: only here Admin stays logged in / Chrome may fill the Admin password */
const isAdminDevice = (): boolean => { try { return window.localStorage.getItem(ADMIN_DEVICE_KEY) === '1'; } catch { return false; } };
const setAdminDevice = (on: boolean) => { try { if (on) window.localStorage.setItem(ADMIN_DEVICE_KEY, '1'); else window.localStorage.removeItem(ADMIN_DEVICE_KEY); } catch { /* ignore */ } };

/** normal login → localStorage (stays after closing the app). Admin on a non-Admin computer → sessionStorage (gone when the app / tab is closed). */
const readSession = (): { id: string; temp: boolean } | null => {
  try {
    const l = window.localStorage.getItem(SESSION_KEY); if (l) return { id: l, temp: false };
    const t = window.sessionStorage.getItem(SESSION_KEY); if (t) return { id: t, temp: true };
  } catch { /* ignore */ }
  return null;
};
const writeSession = (id: any, temp = false) => {
  try {
    window.localStorage.removeItem(SESSION_KEY); window.sessionStorage.removeItem(SESSION_KEY);
    if (id === null) return;
    (temp ? window.sessionStorage : window.localStorage).setItem(SESSION_KEY, String(id));
  } catch { /* private mode – ignore */ }
};

function useIsCompact() {
  const [isCompact, setIsCompact] = useState<boolean>(() => (typeof window !== 'undefined' ? window.innerWidth < 1024 : false));
  useEffect(() => {
    const onResize = () => setIsCompact(window.innerWidth < 1024);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return isCompact;
}

/** /?m=…  or  /?list=…  = public catalog link (no login) */
export default function App() {
  return isPublicCatalogUrl() ? <PublicCatalog /> : <MainApp />;
}

function MainApp() {
  const lang = useLang();
  const [user, setUser] = useState<any>(null);
  const [booting, setBooting] = useState<boolean>(() => readSession() !== null);
  const [tempSession, setTempSession] = useState<boolean>(() => !!readSession()?.temp);

  useEffect(() => { void loadSettings().catch(() => undefined); }, []); // Admin Settings (idle time, limits ...)
  // stay logged in after page refresh (the user record is re-read, so changed rights apply)
  useEffect(() => {
    const ss = readSession();
    if (!ss) return;
    const id = ss.id;
    const la = lastActive();
    if (la && Date.now() - la > (ss.temp ? TEMP_IDLE_LIMIT_MS() : IDLE_LIMIT_MS())) { writeSession(null); setBooting(false); return; }
    (async () => {
      try {
        const { data } = await supabase.from('pommys_users').select('*').eq('id', id).limit(1);
        if (data && data[0]) setUser(await withShowroom(data[0]));
        else writeSession(null);
      } catch {
        /* offline – show login */
      } finally {
        setBooting(false);
      }
    })();
  }, []);

  const handleLogin = (u: any, myAdminPc = false) => {
    const isAdm = normalizeRole(u?.role) === 'ADMIN';
    if (isAdm) setAdminDevice(myAdminPc);
    const temp = isAdm && !myAdminPc;
    writeSession(u.id, temp); setTempSession(temp); touchActive(); setUser(u);
  };
  const handleLogout = () => { void authSignOut(); writeSession(null); setUser(null); void cacheClearKeepOutbox(); };

  // automatic logout after 8 hours of inactivity (checked every minute)
  useEffect(() => {
    if (!user) return;
    let t = 0;
    const mark = () => { const n = Date.now(); if (n - t > 30000) { t = n; touchActive(); } };
    ['click', 'keydown', 'touchstart'].forEach(e => window.addEventListener(e, mark, { passive: true }));
    mark();
    const iv = window.setInterval(() => {
      const la = lastActive();
      if (la && Date.now() - la > (tempSession ? TEMP_IDLE_LIMIT_MS() : IDLE_LIMIT_MS())) { void authSignOut(); writeSession(null); setUser(null); void cacheClearKeepOutbox(); notify(tr('நீண்ட நேரம் செயலற்று இருந்ததால் பாதுகாப்புக்காக வெளியேற்றப்பட்டீர்கள். மீண்டும் உள்நுழையவும்.', 'You were logged out for safety after a long idle time. Please log in again.'), 'info'); }
    }, 60000);
    return () => { ['click', 'keydown', 'touchstart'].forEach(e => window.removeEventListener(e, mark)); window.clearInterval(iv); };
  }, [user, tempSession]);

  return (
    <>
      <ToastHost />
      <div key={lang} style={{ display: 'contents' }}>
      {booting ? (
        <div style={{ display: 'flex', minHeight: '100vh', alignItems: 'center', justifyContent: 'center', color: '#64748b', fontWeight: 'bold' }}>⏳ {tr('ஏற்றுகிறது...', 'Loading...')}</div>
      ) : !user ? (
        <LoginScreen onLogin={handleLogin} />
      ) : (
        <Shell user={user} onLogout={handleLogout} />
      )}
      </div>
    </>
  );
}

function LoginScreen({ onLogin }: { onLogin: (user: any, myAdminPc?: boolean) => void }) {
  const [selectedPortal, setSelectedPortal] = useState<UserRole>('ADMIN');
  const [mobile, setMobile] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [myAdminPc, setMyAdminPc] = useState<boolean>(() => isAdminDevice());
  const [showPw, setShowPw] = useState(false);
  const [unlocked, setUnlocked] = useState(false); // readOnly trick: Chrome does not auto-fill read-only fields
  const trustedPc = isAdminDevice();
  // Admin tab on a computer that is not the Admin's own: Chrome's saved (synced) password must not be filled
  const blockFill = selectedPortal === 'ADMIN' && !trustedPc;

  const meta = LOGIN_TABS.find(t => t.role === selectedPortal) || LOGIN_TABS[0];

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault();
    const wait = lockLeftMs();
    if (wait > 0) { setError(tr(`பல முறை தவறான முயற்சி — ${Math.ceil(wait / 60000)} நிமிடம் கழித்து மீண்டும் முயற்சிக்கவும்.`, `Too many wrong attempts — try again after ${Math.ceil(wait / 60000)} minute(s).`)); return; }
    setLoading(true);
    setError('');
    try {
      const { data, error: dbError } = await supabase
        .from('pommys_users')
        .select('*')
        .eq('mobile_number', mobile.trim())
        .limit(5);
      if (dbError) { setError(tr('சர்வர் பிழை: ', 'Server error: ') + errMsg(dbError)); return; }
      let found: any = null;
      for (const u of data || []) {
        if (await verifyPassword(password.trim(), u.password)) { found = await withShowroom(u); break; }
      }
      if (!found) {
        const left = recordFail();
        logAction(`Login தோல்வி: ${mobile.trim().slice(0, 4)}******`);
        setError(left > 0 ? tr(`மொபைல் எண் அல்லது கடவுச்சொல் தவறு! (இன்னும் ${left} முயற்சி)`, `Wrong mobile number or password! (${left} attempt(s) left)`) : tr('பல முறை தவறான முயற்சி — ' + getSettings().lockMinutes + ' நிமிடம் பூட்டப்பட்டது.', 'Too many wrong attempts — locked for ' + getSettings().lockMinutes + ' minute(s).'));
        return;
      }
      const actualRole = normalizeRole(found.role);
      if (actualRole !== selectedPortal) {
        setError(tr(`அணுகல் மறுக்கப்பட்டது: இந்தக் கணக்கு ${actualRole} கணக்கு. மேலே ${actualRole} நுழைவைத் தேர்வு செய்யவும்.`, `Access denied: this is a ${actualRole} account. Choose the ${actualRole} login above.`));
        return;
      }
      // an old plain-text password is replaced by its hash now (the user notices nothing)
      if (!isHashed(found.password)) {
        try { await supabase.from('pommys_users').update({ password: await hashPassword(password.trim()) }).eq('id', found.id); } catch { /* retried at the next login */ }
      }
      try { await authSignIn(mobile.trim(), password.trim()); } catch (ae: any) { setError(tr('பாதுகாப்பான உள்நுழைவு தோல்வி: ', 'Secure login failed: ') + errMsg(ae)); return; }
      recordOk();
      const { password: _pw, ...safeUser } = found; // the password / hash never travels with the logged-in user
      setAuditUser(safeUser); logAction('Login');
      onLogin(safeUser, actualRole === 'ADMIN' ? myAdminPc : false);
    } catch (err: any) {
      setError(tr('இணைய இணைப்புப் பிழை: ', 'Network error: ') + errMsg(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '100vh', background: '#f1f5f9', padding: 'max(16px, env(safe-area-inset-top)) 16px max(16px, env(safe-area-inset-bottom)) 16px' }}>
      <div style={{ background: 'white', padding: '28px 22px', borderRadius: '14px', boxShadow: '0 10px 25px rgba(0,0,0,0.06)', width: '100%', maxWidth: '460px', textAlign: 'center' }}>
        <div style={{ textAlign: 'right', marginBottom: 6 }}><LangSwitch /></div>
        <img
          src={POMMYS_LOGO_URL}
          alt={tr('பொம்மிஸ் லோகோ', 'Pommys Logo')}
          style={{ height: '64px', marginBottom: '10px', objectFit: 'contain' }}
          onError={e => { const img = e.currentTarget; img.onerror = null; img.src = '/pommys-logo.png'; }}
        />
        <p style={{ color: '#475569', margin: '0 0 18px 0', fontSize: '14px', fontWeight: 'bold' }}>{tr('நுழைவு வகையைத் தேர்வு செய்யவும்', 'Select Login Option')}</p>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '8px', marginBottom: '18px' }}>
          {LOGIN_TABS.map(tab => {
            const on = selectedPortal === tab.role;
            return (
              <button key={tab.role} type="button" onClick={() => { setSelectedPortal(tab.role); setError(''); }}
                style={{ padding: '11px 10px', borderRadius: '8px', border: on ? '2px solid #0f172a' : '1px solid #cbd5e1', background: on ? '#0f172a' : '#f8fafc', color: on ? 'white' : '#1e293b', fontWeight: 'bold', fontSize: '13px', cursor: 'pointer' }}>
                {tab.label}
              </button>
            );
          })}
        </div>

        <div style={{ display: 'inline-block', background: meta.badgeBg, color: meta.badgeColor, padding: '4px 12px', borderRadius: '20px', fontSize: '12px', fontWeight: 'bold', marginBottom: '16px' }}>
          {meta.subtitle}
        </div>

        <form onSubmit={handleLogin} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          {blockFill ? (
            <>
              <input key="adm-id" type="text" name="pm-adm-id" inputMode="tel" autoComplete="off" readOnly={!unlocked} onFocus={() => setUnlocked(true)} placeholder={tr('பயனர் ஐடி / மொபைல் எண்', 'User ID / Mobile Number')} value={mobile} onChange={e => setMobile(e.target.value)} style={styles.input} required />
              <input key="adm-pw" type="text" name="pm-adm-pw" autoComplete="off" autoCapitalize="off" spellCheck={false} readOnly={!unlocked} onFocus={() => setUnlocked(true)} placeholder={tr('கடவுச்சொல்', 'Password')} value={password} onChange={e => setPassword(e.target.value)} aria-label={tr('கடவுச்சொல்', 'Password')} style={{ ...styles.input, ...(showPw ? {} : { WebkitTextSecurity: 'disc' }) } as any} required />
            </>
          ) : (
            <>
              <input key="std-id" type="text" inputMode="tel" autoComplete="username" placeholder={tr('பயனர் ஐடி / மொபைல் எண்', 'User ID / Mobile Number')} value={mobile} onChange={e => setMobile(e.target.value)} style={styles.input} required />
              <input key="std-pw" type={showPw ? 'text' : 'password'} autoComplete="current-password" aria-label={tr('கடவுச்சொல்', 'Password')} placeholder={tr('கடவுச்சொல்', 'Password')} value={password} onChange={e => setPassword(e.target.value)} style={styles.input} required />
            </>
          )}
          {selectedPortal === 'ADMIN' && (
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: '#334155', textAlign: 'left', cursor: 'pointer' }}>
              <input type="checkbox" checked={myAdminPc} onChange={e => setMyAdminPc(e.target.checked)} />
              <span>{tr('இது என் நிர்வாகி கணினி (இங்கு மட்டும் தானாக உள்நுழையும்; மற்ற கணினிகளில் ஒவ்வொரு முறையும் கடவுச்சொல் கேட்கும்)', 'This is my own Admin computer (auto-login here only; other computers always ask for the password)')}</span>
            </label>
          )}
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: '#475569', textAlign: 'left', cursor: 'pointer' }}><input type="checkbox" checked={showPw} onChange={e => setShowPw(e.target.checked)} /> {tr('கடவுச்சொல்லைக் காட்டு', 'Show password')}</label>
          {error && <p role="alert" style={{ color: '#ef4444', fontSize: '13px', margin: 0, fontWeight: 'bold' }}>{error}</p>}
          <button type="submit" disabled={loading} style={styles.primaryBtn}>{loading ? tr('சரிபார்க்கிறது...', 'Authenticating...') : tr(`${selectedPortal} ஆக நுழை`, `Login as ${selectedPortal}`)}</button>
        </form>
      </div>
    </div>
  );
}

function Shell({ user, onLogout }: { user: any; onLogout: () => void }) {
  const isCompact = useIsCompact();
  const [sidebarOpen, setSidebarOpen] = useState(false);

  setAuditUser(user);
  const role = normalizeRole(user?.role);
  const effectiveKeys = getEffectiveMenus(user);
  const allowedMenus = MENU_ITEMS.filter(m => effectiveKeys.includes(m.key) && (!ADMIN_ONLY_MENUS.includes(m.key) || role === 'ADMIN') && m.key !== 'guide');
  const [activeMenu, setActiveMenu] = useState<MenuKey>(allowedMenus[0]?.key || 'catalog');
  // related pages share ONE side-menu entry and switch by tabs on top (rights stay per page)
  const HUBS: { keys: MenuKey[]; label: () => string; tabs: Partial<Record<MenuKey, () => string>> }[] = [
    { keys: ['orders', 'orderform', 'orderreports'], label: () => tr('📋 ஆர்டர்', '📋 Orders'), tabs: { orders: () => tr('📋 ஆர்டர் மேசை', '📋 Order desk'), orderform: () => tr('📝 புதிய ஆர்டர்', '📝 New order'), orderreports: () => tr('📈 ஆர்டர் அறிக்கைகள்', '📈 Order reports') } },
    { keys: ['catalog', 'catphotos'], label: () => tr('📒 கேட்லாக்', '📒 Catalog'), tabs: { catalog: () => tr('📒 கேட்லாக்', '📒 Catalog'), catphotos: () => tr('📷 படங்கள்', '📷 Photos') } },
    { keys: ['records', 'approvals'], label: () => tr('✏️ திருத்தம் & அனுமதி', '✏️ Edits & Approvals'), tabs: { records: () => tr('✏️ பதிவுகளைத் திருத்து / நீக்கு', '✏️ Edit / delete records'), approvals: () => tr('✅ அனுமதிகள்', '✅ Approvals') } },
    { keys: ['reports', 'analysis'], label: () => tr('📊 அறிக்கைகள்', '📊 Reports'), tabs: { reports: () => tr('📦 ஸ்டாக் & துணி அறிக்கைகள்', '📦 Stock & fabric reports'), analysis: () => tr('🔎 தேடல், லாபம் & பகுப்பாய்வு', '🔎 Search, profit & analysis') } }
  ];
  const hubOf = (k: MenuKey) => HUBS.find(h => h.keys.includes(k));
  const hubKeys = (k: MenuKey) => { const h = hubOf(k); return h ? h.keys.filter(x => allowedMenus.some(m => m.key === x)) : [k]; };
  const [showHelp, setShowHelp] = useState(false);
  const [pending, setPending] = useState(0);
  useEffect(() => {
    if (role !== 'ADMIN') return;
    let alive = true;
    const run = () => pendingCount().then(n => { if (alive) setPending(n); }).catch(() => undefined);
    run();
    const t = setInterval(run, 30000);
    return () => { alive = false; clearInterval(t); };
  }, [role, activeMenu]);
  const currentMeta = allowedMenus.find(m => m.key === activeMenu) || allowedMenus[0];
  useEffect(() => { document.title = `${showHelp ? tr('உதவி', 'Help / Guide') : (currentMeta?.label || 'Pommys')} — Pommys ERP`.replace(/^[^\p{L}\p{N}]+/u, ''); }, [showHelp, currentMeta]);
  useEffect(() => {
    if (!isCompact || !sidebarOpen) return;
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setSidebarOpen(false); };
    window.addEventListener('keydown', esc); return () => window.removeEventListener('keydown', esc);
  }, [isCompact, sidebarOpen]);
  const hasQuick = effectiveKeys.includes('grn') || effectiveKeys.includes('cutting') || effectiveKeys.includes('reports');

  // menu history: ← Back button + the browser/phone Back key both return to the previous page
  const [trail, setTrail] = useState<MenuKey[]>([]);
  const select = (key: MenuKey, fromBack = false) => {
    if (!fromBack && key !== activeMenu) {
      setTrail(t => [...t.slice(-19), activeMenu]);
      try { window.history.pushState({ pommys: key }, ''); } catch { /* ignore */ }
    }
    setActiveMenu(key);
    setShowHelp(false);
    if (isCompact) setSidebarOpen(false);
  };
  const goBack = () => {
    const prev = trail[trail.length - 1];
    if (!prev) return;
    setTrail(t => t.slice(0, -1));
    select(prev, true);
  };
  const trailRef = useRef(trail);
  trailRef.current = trail;
  useEffect(() => {
    const onPop = (ev: Event) => {
      const w = window as any;
      if (w.__pommysSkipPop) { w.__pommysSkipPop = false; w.__pommysSkipEvent = ev; return; }
      if ((w.__pommysModals || 0) > 0) return; // a pop-up handles its own Back
      const t = trailRef.current;
      if (t.length === 0) { try { window.history.pushState({ pommys: 'home' }, ''); } catch { /* ignore */ } return; }
      setTrail(t.slice(0, -1));
      setActiveMenu(t[t.length - 1]);
      setShowHelp(false);
    };
    try { window.history.replaceState({ pommys: 'start' }, ''); window.history.pushState({ pommys: 'home' }, ''); } catch { /* ignore */ }
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const page = (key: MenuKey) => {
    if (!allowedMenus.some(m => m.key === key)) return <div style={styles.card}>🔒 {tr('இந்தப் பக்கத்துக்கு உங்களுக்கு அனுமதி இல்லை.', 'You do not have permission to open this page.')}</div>;
    switch (key) {
      case 'dashboard': return <DashboardHome onNavigate={select} allowedMenus={allowedMenus} />;
      case 'grn': return <GRNModule />;
      case 'cutting': return <CuttingModule user={user} />;
      case 'production': return <ProductionModule user={user} />;
      case 'storeroom': return <StoreRoomModule user={user} />;
      case 'readystock': return <ReadyStockModule user={user} canDelete={role === 'ADMIN' || role === 'OFFICE'} />;
      case 'catalog': return <CatalogModule hideCostRate={role === 'CUSTOMER' || role === 'SHOWROOM'} hideStockQty={role === 'CUSTOMER'} canEdit={role !== 'CUSTOMER' && role !== 'SHOWROOM'} mrpOnly={role === 'SHOWROOM'} hideMrp={role === 'CUSTOMER'} />;
      case 'catphotos': return <CatalogPhotosModule />;
      case 'costing': return <CostingModule admin={role === 'ADMIN'} />;
      case 'networth': return <NetPositionModule />;
      case 'tailor': return <TailorModule user={user} />;
      case 'reports': return <ReportsModule />;
      case 'trading': return <TradingModule user={user} />;
      case 'analysis': return <AnalysisModule user={user} onNavigate={select} />;
      case 'records': return <RecordsModule user={user} />;
      case 'approvals': return role === 'ADMIN' ? <ApprovalsModule admin={user} /> : null;
      case 'security': return role === 'ADMIN' ? <SecurityModule currentUser={user} /> : null;
      case 'settings': return role === 'ADMIN' ? <SettingsModule /> : null;
      case 'yearclosing': return <YearClosingModule />;
      case 'masters': return <MastersModule user={user} />;
      case 'orderreports': return <OrderReports user={user} />;
      case 'datafix': return <DataFixModule onNavigate={select} />;
      case 'stockplan': return role === 'ADMIN' ? <StockPlanner /> : null;
      case 'orderform': return <OrderEntryModule user={user} onNavigate={select} />;
    case 'orders': return <OrdersModule user={user} onNavigate={select} />;
      default: return null;
    }
  };

  return (
    <div style={{ display: 'flex', minHeight: '100vh', width: '100%', maxWidth: '100vw', overflowX: 'hidden', background: '#f8fafc' }}>
      {isCompact && sidebarOpen && (
        <div onClick={() => setSidebarOpen(false)} style={{ position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.55)', zIndex: 998 }} />
      )}

      <div className="no-print" inert={isCompact && !sidebarOpen} aria-hidden={isCompact && !sidebarOpen ? true : undefined} style={{
        width: '265px', maxWidth: '82vw', background: '#0f172a', color: 'white', display: 'flex', flexDirection: 'column', flexShrink: 0,
        ...(isCompact
          ? { position: 'fixed', top: 0, left: 0, bottom: 0, zIndex: 999, transform: sidebarOpen ? 'translateX(0)' : 'translateX(-105%)', transition: 'transform 0.25s ease-in-out', boxShadow: sidebarOpen ? '8px 0 24px rgba(0,0,0,0.35)' : 'none', paddingTop: 'env(safe-area-inset-top)' }
          : { position: 'sticky', top: 0, height: '100vh' })
      }}>
        <div style={{ padding: '16px', borderBottom: '1px solid #1e293b', textAlign: 'center', background: 'white', position: 'relative' }}>
          {isCompact && (
            <button type="button" onClick={() => setSidebarOpen(false)} aria-label={tr('மெனுவை மூடு', 'Close Menu')}
              style={{ position: 'absolute', top: '10px', right: '10px', background: '#f1f5f9', color: '#0f172a', border: '1px solid #cbd5e1', borderRadius: '6px', width: '30px', height: '30px', fontWeight: 'bold', cursor: 'pointer' }}>✕</button>
          )}
          <img src={POMMYS_LOGO_URL} alt={tr('பொம்மிஸ் லோகோ', 'Pommys Logo')} style={{ height: '42px', objectFit: 'contain' }}
            onError={e => { const img = e.currentTarget; img.onerror = null; img.src = '/pommys-logo.png'; }} />
          <div style={{ fontSize: '12px', color: '#475569', marginTop: '6px', fontWeight: 'bold' }}>{user?.full_name || 'User'} ({role})</div>
          <div style={{ marginTop: 8 }}><LangSwitch /></div>
        </div>

        <div role="navigation" aria-label={tr('முதன்மை மெனு', 'Main menu')} style={{ flex: 1, padding: '10px 0', display: 'flex', flexDirection: 'column', gap: '2px', overflowY: 'auto' }}>
          {(['main', 'entry', 'report', 'admin'] as MenuGroup[]).map(g => {
            const items = allowedMenus.filter(m => { const h = hubOf(m.key); return (h ? MENU_GROUP[allowedMenus.find(x => h.keys.includes(x.key))!.key] : MENU_GROUP[m.key]) === g && (!h || allowedMenus.find(x => h.keys.includes(x.key))!.key === m.key); });
            if (!items.length) return null;
            return (
              <div key={g} style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                {GROUP_TITLE[g] && <div style={{ padding: '12px 18px 4px', fontSize: '11px', letterSpacing: '1px', color: g === 'entry' ? '#fbbf24' : g === 'report' ? '#38bdf8' : '#94a3b8', fontWeight: 'bold', borderTop: '1px solid #1e293b', marginTop: '6px' }}>{GROUP_TITLE[g]}</div>}
                {items.map(item => (
                  <div key={item.key} role="button" tabIndex={0} aria-current={hubKeys(item.key).includes(activeMenu) && !showHelp ? 'page' : undefined} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select(hubKeys(item.key)[0]); } }} style={styles.menuItem(hubKeys(item.key).includes(activeMenu))} onClick={() => select(hubKeys(item.key)[0])}>{hubOf(item.key)?.label() || item.label}{hubKeys(item.key).includes('approvals') && pending > 0 && <span style={{ marginLeft: '8px', background: '#dc2626', color: 'white', borderRadius: '10px', padding: '1px 8px', fontSize: '11px', fontWeight: 'bold' }}>{pending}</span>}</div>
                ))}
              </div>
            );
          })}
          {effectiveKeys.includes('guide') && <div role="button" tabIndex={0} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setShowHelp(true); if (isCompact) setSidebarOpen(false); } }} style={styles.menuItem(showHelp)} onClick={() => { setShowHelp(true); if (isCompact) setSidebarOpen(false); }}>{tr('📖 உதவி', '📖 Help / Guide')}</div>}
        </div>

        <div style={{ padding: '14px 16px max(14px, env(safe-area-inset-bottom)) 16px', borderTop: '1px solid #1e293b' }}>
          <button type="button" onClick={onLogout} style={styles.logoutBtn}>{tr('வெளியேறு', 'Logout')}</button>
        </div>
      </div>

      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0, width: '100%' }}>
        <div className="no-print" style={{ background: 'white', padding: isCompact ? 'max(12px, env(safe-area-inset-top)) 14px 12px 14px' : '14px 24px', borderBottom: '1px solid #e2e8f0', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap', position: 'sticky', top: 0, zIndex: 50 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0, flex: '1 1 auto' }}>
            {isCompact && (
              <button type="button" onClick={() => setSidebarOpen(true)} aria-label={tr('மெனுவைத் திற', 'Open Menu')}
                style={{ background: '#0f172a', color: 'white', border: 'none', borderRadius: '8px', padding: '8px 12px', fontSize: '15px', fontWeight: 'bold', cursor: 'pointer', flexShrink: 0 }}>☰ {tr('மெனு', 'Menu')}</button>
            )}
            <h3 style={{ margin: 0, color: '#0f172a', fontSize: isCompact ? '15px' : '18px', lineHeight: 1.3, wordBreak: 'break-word' }}>{showHelp ? tr('📖 உதவி', '📖 Help / Guide') : currentMeta?.title}</h3>
          </div>

          {hasQuick && (
            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
              {effectiveKeys.includes('grn') && <button type="button" onClick={() => select('grn')} style={{ ...styles.secondaryBtn, padding: '6px 10px', fontSize: '12px' }}>+ {tr('பதிவு / ஸ்டாக்', 'Entry / Stock')}</button>}
              {effectiveKeys.includes('cutting') && <button type="button" onClick={() => select('cutting')} style={{ ...styles.secondaryBtn, padding: '6px 10px', fontSize: '12px' }}>+ {tr('கட்டிங்', 'Cutting')}</button>}
              {effectiveKeys.includes('reports') && <button type="button" onClick={() => select('reports')} style={{ ...styles.secondaryBtn, padding: '6px 10px', fontSize: '12px' }}>{tr('அறிக்கைகள்', 'Reports')}</button>}
            </div>
          )}
        </div>

        <OfflineBanner />
        <div id="main-content" role="main" style={{ flex: 1, padding: isCompact ? '14px 12px 60px 12px' : '22px', overflowY: 'auto', minWidth: 0 }}>
          {trail.length > 0 && !showHelp && (
            <button type="button" onClick={goBack} style={{ ...styles.secondaryBtn, marginBottom: '12px', padding: '6px 14px', fontWeight: 'bold' }}>← {tr('பின்', 'Back')}{trail[trail.length - 1] ? ` (${(MENU_ITEMS.find(m => m.key === trail[trail.length - 1])?.label || '').replace(/^\S+\s/, '')})` : ''}</button>
          )}
          {/* key = remount on menu change so every module loads fresh data */}
          {!showHelp && hubKeys(activeMenu).length > 1 && <div className="no-print" style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12, borderBottom: '2px solid #e2e8f0', paddingBottom: 8 }}>{hubKeys(activeMenu).map(k => <button key={k} type="button" onClick={() => select(k)} style={{ ...styles.secondaryBtn, fontWeight: 800, background: activeMenu === k ? '#0f172a' : '#f1f5f9', color: activeMenu === k ? 'white' : '#334155' }}>{hubOf(k)?.tabs[k]?.() || k}{k === 'approvals' && pending > 0 ? ` (${pending})` : ''}</button>)}</div>}
          <div key={showHelp ? 'help' : activeMenu}><ErrorBoundary><Suspense fallback={<div style={{ ...styles.card, color: '#64748b' }}>⏳ {tr('திறக்கிறது...', 'Opening...')}</div>}>{showHelp ? <HelpModule allowed={effectiveKeys} /> : page(activeMenu)}</Suspense></ErrorBoundary></div>
        </div>
      </div>
    </div>
  );
}
