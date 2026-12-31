import { useCallback, useEffect, useState } from 'react';
import {
  Award,
  BarChart3,
  Bell,
  BookOpenCheck,
  Briefcase,
  FolderLock,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  RefreshCw,
  Scale,
  Settings,
  Sun,
  Users,
  Volume2,
  VolumeX,
  Wallet,
  X,
} from 'lucide-react';
import { isSfxEnabled, playSfx, setSfxEnabled } from './lib/sfx';
import { nexusApi, setApiBearerToken, setOnUnauthorized } from './lib/apiClient';
import {
  DEFAULT_SETTINGS,
  PortfolioSnapshot,
  loadPortfolio,
} from './lib/cmsService';
import { exportPortfolioExcel } from './lib/exports';
import { ModuleKey, UserProfile } from './types/cms';
import { BrandMark } from './components/BrandMark';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LoginView } from './components/LoginView';
import { CaseWorkbench } from './components/CaseWorkbench';
import { CasePrintModal } from './components/CasePrintModal';
import { NewCaseModal } from './components/NewCaseModal';
import { DashboardView } from './components/views/DashboardView';
import { CasesView } from './components/views/CasesView';
import { FinanceView } from './components/views/FinanceView';
import { PartiesView } from './components/views/PartiesView';
import { LegalOpsView } from './components/views/LegalOpsView';
import { AdminOpsView } from './components/views/AdminOpsView';

const ADMIN_AVATAR = '/src/assets/images/brandex_avatar_admin_1798568124056.jpg';

const NAV_GROUPS: Array<{
  title: string;
  items: Array<{ key: ModuleKey; label: string; icon: typeof LayoutDashboard }>;
}> = [
  {
    title: 'Core Workspace',
    items: [
      { key: 'dashboard', label: 'Command Center', icon: LayoutDashboard },
      { key: 'cases', label: 'Case Register', icon: Briefcase },
      { key: 'clients', label: 'Clients', icon: Users },
    ],
  },
  {
    title: 'Financial Ops',
    items: [
      { key: 'ledger', label: 'Ledger & Payments', icon: Wallet },
    ],
  },
  {
    title: 'Legal Ops',
    items: [
      { key: 'journals', label: 'Monitoring', icon: BookOpenCheck },
      { key: 'oppositions', label: 'Oppositions', icon: Scale },
      { key: 'documents', label: 'Document Vault', icon: FolderLock },
      { key: 'certificates', label: 'Delivery', icon: Award },
    ],
  },
  {
    title: 'Oversight & Admin',
    items: [
      { key: 'notifications', label: 'Reminders', icon: Bell },
      { key: 'reports', label: 'Reports & Export', icon: BarChart3 },
      { key: 'audit', label: 'Audit History', icon: History },
      { key: 'settings', label: 'Roles & Settings', icon: Settings },
    ],
  },
];

const MODULE_TITLES: Record<ModuleKey, string> = {
  dashboard: 'Command Center',
  cases: 'Case Management Register',
  clients: 'Client Accounts',
  ledger: 'Financial Ops · Ledger & Allocations',
  journals: 'Monitoring (Exact TM / Class Match)',
  oppositions: 'Opposition Proceedings',
  documents: 'Document Vault',
  certificates: 'Delivery & Dispatch',
  notifications: 'Reminders & Alerts',
  reports: 'Reports & Analytics',
  audit: 'Immutable Audit Logs',
  settings: 'Roles & System Settings',
};

const EMPTY_PORTFOLIO: PortfolioSnapshot = {
  cases: [],
  clients: [],
  ledger: [],
  clientPayments: [],
  oppositions: [],
  journals: [],
  documents: [],
  auditLogs: [],
  savedViews: [],
  notifications: [],
  users: [],
  settings: DEFAULT_SETTINGS,
};

function AppShell() {
  const [dark, setDark] = useState<boolean>(() => {
    try {
      return localStorage.getItem('brandex-theme') === 'dark';
    } catch {
      return false;
    }
  });
  const [sfxOn, setSfxOn] = useState<boolean>(() => isSfxEnabled());
  const [authReady, setAuthReady] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [googleClientId, setGoogleClientId] = useState<string>(
    ((import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined) || '').trim()
  );
  const [configLoading, setConfigLoading] = useState(true);
  const [configError, setConfigError] = useState<string | null>(null);
  const [apiReachable, setApiReachable] = useState(true);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [portfolio, setPortfolio] = useState<PortfolioSnapshot>(EMPTY_PORTFOLIO);
  const [dataLoading, setDataLoading] = useState(false);

  const [activeModule, setActiveModule] = useState<ModuleKey>('dashboard');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [selectedCaseId, setSelectedCaseId] = useState<string | null>(null);
  const [printCaseId, setPrintCaseId] = useState<string | null>(null);
  const [showNewCase, setShowNewCase] = useState(false);
  const [toast, setToast] = useState<{ msg: string; tone: 'ok' | 'err' } | null>(null);
  const [avatarErr, setAvatarErr] = useState(false);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    try {
      localStorage.setItem('brandex-theme', dark ? 'dark' : 'light');
    } catch {
      // ignore storage quota
    }
  }, [dark]);

  const notify = useCallback((msg: string, tone: 'ok' | 'err' = 'ok') => {
    let displayMsg = msg;
    if (tone === 'err' && msg.startsWith('{')) {
      try {
        const parsed = JSON.parse(msg) as { error?: string; operationType?: string; path?: string | null };
        if (parsed.error) {
          displayMsg = `${parsed.error}${parsed.path ? ` (${parsed.operationType || 'op'} ${parsed.path})` : ''}`;
        }
      } catch {
        // keep original message
      }
    }
    if (tone === 'err') playSfx('error');
    else playSfx('success');
    setToast({ msg: displayMsg, tone });
    window.setTimeout(() => setToast((cur) => (cur?.msg === displayMsg ? null : cur)), 5000);
  }, []);

  const refreshData = useCallback(async (userProf?: UserProfile | null) => {
    const activeProf = userProf || profile;
    if (!activeProf) return;
    setDataLoading(true);
    try {
      const snap = await loadPortfolio(activeProf);
      setPortfolio(snap);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to load workspace data.', 'err');
    } finally {
      setDataLoading(false);
    }
  }, [profile, notify]);

  useEffect(() => {
    setOnUnauthorized(() => {
      setApiBearerToken(null);
      setProfile(null);
      setPortfolio(EMPTY_PORTFOLIO);
      setSelectedCaseId(null);
      setPrintCaseId(null);
      setAuthError('Your session expired. Please sign in with Google again.');
    });

    let active = true;
    const init = async () => {
      try {
        const cfg = await nexusApi.authConfig();
        if (active) {
          setApiReachable(true);
          setConfigError(null);
          if (cfg.googleClientId) {
            setGoogleClientId(cfg.googleClientId);
          }
        }
      } catch (err) {
        if (active) {
          setApiReachable(false);
          setConfigError(
            err instanceof Error
              ? err.message
              : 'Unable to reach /api/auth/config from this origin.'
          );
        }
      } finally {
        if (active) {
          setConfigLoading(false);
          setAuthReady(true);
        }
      }
    };
    void init();

    return () => {
      active = false;
      setOnUnauthorized(null);
    };
  }, []);

  const handleGoogleCredential = useCallback(async (idToken: string) => {
    setAuthError(null);
    setAuthBusy(true);
    try {
      setApiBearerToken(idToken);
      const prof = await nexusApi.me();
      setProfile(prof);
      await refreshData(prof);
    } catch (err) {
      setApiBearerToken(null);
      setProfile(null);
      setPortfolio(EMPTY_PORTFOLIO);
      setAuthError(err instanceof Error ? err.message : 'Sign-in verification failed.');
    } finally {
      setAuthBusy(false);
    }
  }, [refreshData]);

  const handleSignOut = () => {
    setSelectedCaseId(null);
    setPrintCaseId(null);
    setApiBearerToken(null);
    setProfile(null);
    setPortfolio(EMPTY_PORTFOLIO);
    setAuthError(null);
    try {
      const g = (window as { google?: { accounts?: { id?: { disableAutoSelect?: () => void } } } }).google;
      g?.accounts?.id?.disableAutoSelect?.();
    } catch {
      // ignore if GSI script not loaded
    }
  };

  const handleExportExcel = () => {
    exportPortfolioExcel({
      cases: portfolio.cases,
      ledger: portfolio.ledger,
      oppositions: portfolio.oppositions,
      journals: portfolio.journals,
      auditLogs: portfolio.auditLogs,
      currency: portfolio.settings.currency,
    });
    notify('Excel workbook downloaded.');
  };

  if (!authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--canvas)] text-[var(--ink)]">
        <div className="text-sm text-[var(--ink-muted)] font-medium">Loading Brandex Nexus...</div>
      </div>
    );
  }

  if (!profile) {
    const host = typeof window !== 'undefined' ? window.location.hostname : '';
    const runtimeLabel =
      host === 'br-nexus-cms.vercel.app'
        ? 'Production (Vercel)'
        : host === 'br-nexus.ai.studio'
        ? 'Published Preview (AI Studio)'
        : host.includes('ais-dev-') || host.includes('ais-pre-') || host === 'localhost' || host === '127.0.0.1'
        ? 'Isolated Editor Preview'
        : host || 'Web Client';
    return (
      <LoginView
        googleClientId={googleClientId}
        configLoading={configLoading}
        configError={configError}
        apiReachable={apiReachable}
        runtimeLabel={runtimeLabel}
        onGoogleCredential={handleGoogleCredential}
        loading={authBusy}
        error={authError}
        dark={dark}
        onToggleTheme={() => setDark((d) => !d)}
      />
    );
  }

  const selectedCase = portfolio.cases.find((c) => c.id === selectedCaseId) || null;
  const printCase = portfolio.cases.find((c) => c.id === printCaseId) || null;
  const year = new Date().getFullYear();
  const nSeriesCount = portfolio.cases.filter((c) => c.caseRef.startsWith(`N-${year}-`)).length;
  const nextRefSuggestion = `N-${year}-${String(nSeriesCount + 1).padStart(4, '0')}`;

  const SidebarContent = (
    <div className="flex flex-col h-full bg-[#20132E] text-white">
      <div className={`px-4 py-4 border-b border-white/10 flex items-center gap-2 ${sidebarCollapsed ? 'justify-center' : 'justify-between'}`}>
        <BrandMark dark size="sm" variant={sidebarCollapsed ? 'compact' : 'banner'} showWordmark={!sidebarCollapsed} showTagline={false} />
        <button
          type="button"
          onClick={() => setSidebarCollapsed((c) => !c)}
          className="hidden lg:inline-flex p-1.5 rounded-lg text-white/60 hover:text-white hover:bg-white/10 cursor-pointer"
          aria-label="Collapse sidebar"
        >
          {sidebarCollapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
        {NAV_GROUPS.map((group) => (
          <div key={group.title}>
            {!sidebarCollapsed && (
              <div className="px-3 mb-1.5 text-[11px] font-medium text-[#C5A568]/80 tracking-wide">
                {group.title}
              </div>
            )}
            <div className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = item.icon;
                const active = activeModule === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => {
                      if (activeModule !== item.key) playSfx('click');
                      setActiveModule(item.key);
                      setMobileMenuOpen(false);
                    }}
                    title={sidebarCollapsed ? item.label : undefined}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-[13px] font-medium transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#FF6418] text-white'
                        : 'text-white/75 hover:text-white hover:bg-white/10'
                    } ${sidebarCollapsed ? 'justify-center px-2' : ''}`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    {!sidebarCollapsed && <span className="truncate whitespace-nowrap">{item.label}</span>}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      <div className="p-3 border-t border-white/10">
        <div className={`flex items-center gap-2.5 px-2 py-2 ${sidebarCollapsed ? 'justify-center' : ''}`}>
          <div className="w-8 h-8 rounded-lg overflow-hidden bg-[#351354] shrink-0 border border-[#C5A568]/40">
            {!avatarErr ? (
              <img
                src={profile.photoURL || ADMIN_AVATAR}
                alt={profile.displayName}
                referrerPolicy="no-referrer"
                onError={() => setAvatarErr(true)}
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center text-xs font-bold text-[#C5A568]">
                {profile.displayName.slice(0, 2).toUpperCase()}
              </div>
            )}
          </div>
          {!sidebarCollapsed && (
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold text-white truncate">
                {profile.role === 'admin' ? 'EHTASHAM UD DIN SIDDIQUI' : profile.displayName}
              </div>
              <div
                className="text-[11px] text-[#C5A568] truncate"
                title={profile.role === 'admin' ? 'Advocate (IP Attorney) · CEO / Director' : profile.role}
              >
                {profile.role === 'admin' ? 'Advocate (IP Attorney) · CEO' : profile.role}
              </div>
            </div>
          )}
          {!sidebarCollapsed && (
            <button
              type="button"
              onClick={handleSignOut}
              className="p-1.5 rounded-lg text-white/60 hover:text-white hover:bg-white/10 cursor-pointer"
              title="Sign out"
            >
              <LogOut className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[var(--canvas)] text-[var(--ink)]">
      {/* Desktop Sidebar */}
      <aside
        className={`no-print hidden lg:block shrink-0 transition-all duration-200 sticky top-0 h-screen ${
          sidebarCollapsed ? 'w-[72px]' : 'w-[252px]'
        }`}
      >
        {SidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="no-print fixed inset-0 z-50 lg:hidden flex">
          <div className="w-[260px] h-full shadow-2xl">{SidebarContent}</div>
          <div className="flex-1 bg-black/50" onClick={() => setMobileMenuOpen(false)} />
        </div>
      )}

      {/* Main Content Area */}
      <div className="no-print flex-1 flex flex-col min-w-0">
        {/* Clean Executive Top Header */}
        <header className="sticky top-0 z-20 h-16 px-4 sm:px-6 lg:px-8 border-b border-[var(--line)] bg-[var(--surface)]/95 backdrop-blur flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 -ml-2 rounded-lg hover:bg-[var(--surface-subtle)] cursor-pointer"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <h1 className="font-display text-lg font-bold tracking-tight truncate">
              {MODULE_TITLES[activeModule]}
            </h1>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => refreshData(profile)}
              disabled={dataLoading}
              className="p-2 rounded-lg border border-[var(--line)] hover:bg-[var(--surface-subtle)] text-[var(--ink-muted)] transition-colors cursor-pointer"
              title="Refresh workspace"
            >
              <RefreshCw className={`w-4 h-4 ${dataLoading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={() => {
                const next = !sfxOn;
                setSfxOn(next);
                setSfxEnabled(next);
                if (next) playSfx('toggle');
              }}
              className="p-2 rounded-lg border border-[var(--line)] hover:bg-[var(--surface-subtle)] text-[var(--ink-muted)] transition-colors cursor-pointer"
              title={sfxOn ? 'Mute UI sound effects' : 'Enable UI sound effects'}
              aria-label="Toggle sound effects"
            >
              {sfxOn ? <Volume2 className="w-4 h-4 text-[#FF6418]" /> : <VolumeX className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => {
                playSfx('toggle');
                setDark((d) => !d);
              }}
              className="p-2 rounded-lg border border-[var(--line)] hover:bg-[var(--surface-subtle)] text-[var(--ink-muted)] transition-colors cursor-pointer"
              title="Toggle light/dark mode"
            >
              {dark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            {['admin', 'manager', 'associate'].includes(profile.role) && (
              <button
                type="button"
                onClick={() => {
                  playSfx('click');
                  setShowNewCase(true);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#FF6418] hover:bg-[#e55612] active:scale-[0.98] text-white text-xs font-semibold whitespace-nowrap shrink-0 transition-all cursor-pointer shadow-xs"
              >
                <Plus className="w-3.5 h-3.5" />
                New Application
              </button>
            )}
          </div>
        </header>

        {/* Active Module Viewport */}
        <main key={activeModule} className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1600px] w-full mx-auto animate-fade-up">
          {activeModule === 'dashboard' && (
            <DashboardView
              cases={portfolio.cases}
              ledger={portfolio.ledger}
              oppositions={portfolio.oppositions}
              journals={portfolio.journals}
              settings={portfolio.settings}
              profile={profile}
              onOpenCase={setSelectedCaseId}
              onNewCase={() => setShowNewCase(true)}
              onNavigate={setActiveModule}
            />
          )}

          {activeModule === 'cases' && (
            <CasesView
              cases={portfolio.cases}
              clients={portfolio.clients}
              savedViews={portfolio.savedViews}
              profile={profile}
              onOpenCase={setSelectedCaseId}
              onNewCase={() => setShowNewCase(true)}
              onExportExcel={handleExportExcel}
              onRefresh={() => refreshData(profile)}
              notify={notify}
            />
          )}

          {activeModule === 'clients' && (
            <PartiesView
              clients={portfolio.clients}
              cases={portfolio.cases}
              ledger={portfolio.ledger}
              clientPayments={portfolio.clientPayments}
              settings={portfolio.settings}
              profile={profile}
              onOpenCase={setSelectedCaseId}
              onRefresh={() => refreshData(profile)}
              notify={notify}
            />
          )}

          {activeModule === 'ledger' && (
            <FinanceView
              clients={portfolio.clients}
              cases={portfolio.cases}
              ledger={portfolio.ledger}
              clientPayments={portfolio.clientPayments}
              settings={portfolio.settings}
              profile={profile}
              onRefresh={() => refreshData(profile)}
              onOpenCase={setSelectedCaseId}
              notify={notify}
            />
          )}

          {(activeModule === 'journals' ||
            activeModule === 'oppositions' ||
            activeModule === 'documents' ||
            activeModule === 'certificates') && (
            <LegalOpsView
              mode={activeModule}
              cases={portfolio.cases}
              journals={portfolio.journals}
              oppositions={portfolio.oppositions}
              documents={portfolio.documents}
              profile={profile}
              onOpenCase={setSelectedCaseId}
              onRefresh={() => refreshData(profile)}
              notify={notify}
            />
          )}

          {(activeModule === 'notifications' ||
            activeModule === 'reports' ||
            activeModule === 'audit' ||
            activeModule === 'settings') && (
            <AdminOpsView
              mode={activeModule}
              cases={portfolio.cases}
              ledger={portfolio.ledger}
              journals={portfolio.journals}
              documents={portfolio.documents}
              auditLogs={portfolio.auditLogs}
              notifications={portfolio.notifications}
              users={portfolio.users}
              settings={portfolio.settings}
              profile={profile}
              onOpenCase={setSelectedCaseId}
              onExportExcel={handleExportExcel}
              onRefresh={() => refreshData(profile)}
              notify={notify}
            />
          )}
        </main>
      </div>

      {/* Case Workbench Drawer */}
      {selectedCase && !printCase && (
        <CaseWorkbench
          caseItem={selectedCase}
          ledger={portfolio.ledger}
          oppositions={portfolio.oppositions}
          documents={portfolio.documents}
          auditLogs={portfolio.auditLogs}
          settings={portfolio.settings}
          profile={profile}
          onClose={() => setSelectedCaseId(null)}
          onPrint={() => setPrintCaseId(selectedCase.id)}
          onRefresh={() => refreshData(profile)}
          notify={notify}
        />
      )}

      {/* A4 Case Print Preview */}
      {printCase && (
        <CasePrintModal
          caseItem={printCase}
          ledger={portfolio.ledger}
          oppositions={portfolio.oppositions}
          documents={portfolio.documents}
          auditLogs={portfolio.auditLogs}
          settings={portfolio.settings}
          onClose={() => setPrintCaseId(null)}
        />
      )}

      {/* New Application Modal */}
      {showNewCase && (
        <NewCaseModal
          clients={portfolio.clients}
          existingCases={portfolio.cases}
          settings={portfolio.settings}
          profile={profile}
          nextRefSuggestion={nextRefSuggestion}
          onClose={() => setShowNewCase(false)}
          onCreated={async (id) => {
            setShowNewCase(false);
            await refreshData(profile);
            setSelectedCaseId(id);
            notify('New application created at Stage 1 — Application Filed.');
          }}
        />
      )}

      {/* Toast Notification */}
      {toast && (
        <div
          className={`no-print fixed bottom-5 right-5 z-50 max-w-sm px-4 py-3 rounded-xl shadow-xl border text-xs font-medium flex items-center gap-3 animate-toast-pop ${
            toast.tone === 'err'
              ? 'bg-red-600 text-white border-red-700'
              : 'bg-[#20132E] text-white border-[#C5A568]/40'
          }`}
        >
          <span className="flex-1">{toast.msg}</span>
          <button type="button" onClick={() => setToast(null)} className="text-white/70 hover:text-white cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppShell />
    </ErrorBoundary>
  );
}
