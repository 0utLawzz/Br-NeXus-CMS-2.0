import { useEffect, useRef, useState } from 'react';
import { ShieldCheck, Sun, Moon, Scale, FileCheck2, Landmark, Loader2 } from 'lucide-react';
import { BrandMark } from './BrandMark';

const HERO_IMG = '/src/assets/images/brandex_signin_hero_1798568123316.jpg';

interface GoogleAccountsId {
  initialize(config: {
    client_id: string;
    callback: (response: { credential?: string }) => void;
    auto_select?: boolean;
    cancel_on_tap_outside?: boolean;
  }): void;
  renderButton(
    parent: HTMLElement,
    options: {
      theme?: 'outline' | 'filled_blue' | 'filled_black';
      size?: 'large' | 'medium' | 'small';
      text?: 'signin_with' | 'signup_with' | 'continue_with' | 'signin';
      shape?: 'rectangular' | 'pill' | 'circle' | 'square';
      width?: number;
      logo_alignment?: 'left' | 'center';
    }
  ): void;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: GoogleAccountsId;
      };
    };
  }
}

interface LoginViewProps {
  googleClientId: string;
  configLoading: boolean;
  configError?: string | null;
  apiReachable?: boolean;
  runtimeLabel?: string;
  onGoogleCredential: (idToken: string) => Promise<void>;
  loading: boolean;
  error: string | null;
  dark: boolean;
  onToggleTheme: () => void;
}

export function LoginView({
  googleClientId,
  configLoading,
  configError = null,
  apiReachable = true,
  runtimeLabel = 'Published App',
  onGoogleCredential,
  loading,
  error,
  dark,
  onToggleTheme,
}: LoginViewProps) {
  const [imgErr, setImgErr] = useState(false);
  const [scriptReady, setScriptReady] = useState(() => Boolean(window.google?.accounts?.id));
  const [scriptError, setScriptError] = useState<string | null>(null);
  const btnContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (window.google?.accounts?.id) {
      setScriptReady(true);
      return;
    }
    const existing = document.getElementById('google-gsi-client') as HTMLScriptElement | null;
    if (existing) {
      const onLoad = () => setScriptReady(true);
      existing.addEventListener('load', onLoad);
      return () => existing.removeEventListener('load', onLoad);
    }
    const script = document.createElement('script');
    script.id = 'google-gsi-client';
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => setScriptReady(true);
    script.onerror = () =>
      setScriptError('Could not load Google Sign-In script. Check network or browser blockers.');
    document.head.appendChild(script);
  }, []);

  useEffect(() => {
    if (!scriptReady || !googleClientId || !btnContainerRef.current || !window.google?.accounts?.id) {
      return;
    }
    btnContainerRef.current.innerHTML = '';
    window.google.accounts.id.initialize({
      client_id: googleClientId,
      auto_select: false,
      cancel_on_tap_outside: true,
      callback: (response) => {
        if (response.credential) {
          void onGoogleCredential(response.credential);
        }
      },
    });
    window.google.accounts.id.renderButton(btnContainerRef.current, {
      theme: dark ? 'filled_black' : 'filled_blue',
      size: 'large',
      text: 'continue_with',
      shape: 'rectangular',
      width: 320,
      logo_alignment: 'left',
    });
  }, [scriptReady, googleClientId, dark, onGoogleCredential]);

  const combinedError = error || scriptError;

  return (
    <div className="min-h-screen grid grid-cols-1 lg:grid-cols-12 bg-[var(--canvas)] text-[var(--ink)]">
      {/* Left Architectural Hero Column */}
      <div className="relative lg:col-span-7 bg-[#20132E] text-white overflow-hidden flex flex-col justify-between p-8 sm:p-12 lg:p-16 min-h-[340px]">
        {!imgErr && (
          <img
            src={HERO_IMG}
            alt="BRANDEX LAW ASSOCIATE executive conference suite"
            referrerPolicy="no-referrer"
            onError={() => setImgErr(true)}
            className="absolute inset-0 w-full h-full object-cover opacity-55"
          />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-[#20132E] via-[#20132E]/75 to-[#351354]/60" />

        <div className="relative z-10 flex items-center justify-between gap-4">
          <BrandMark dark size="lg" variant="banner" showWordmark showTagline />
          <button
            type="button"
            onClick={onToggleTheme}
            className="p-2.5 rounded-lg border border-white/15 bg-white/5 hover:bg-white/10 text-white/90 transition-colors cursor-pointer"
            aria-label="Toggle color theme"
          >
            {dark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>

        <div className="relative z-10 max-w-xl py-10 lg:py-0">
          <p className="text-xs font-medium tracking-wider text-[#C5A568] mb-3">
            BRANDEX LAW ASSOCIATE · Intellectual Property Operations
          </p>
          <h1 className="font-display text-3xl sm:text-4xl lg:text-[42px] font-bold leading-[1.15] tracking-tight text-white [text-wrap:balance]">
            Every Case. Every Stage. One System.
          </h1>
          <p className="mt-4 text-[15px] leading-relaxed text-white/80 max-w-lg">
            End-to-end trademark and copyright case management engineered with ledger-enforced
            stage transitions, client ledger accounting, opposition proceedings, and
            executive A4 reporting.
          </p>

          <div className="mt-10 grid grid-cols-1 sm:grid-cols-3 gap-6 pt-8 border-t border-white/15">
            <div>
              <Scale className="w-4 h-4 text-[#FF6418] mb-2" />
              <div className="text-sm font-semibold text-white">4-Stage Pipeline</div>
              <div className="text-xs text-white/70 mt-1">
                Hearing &amp; acceptance paths preserved with full history.
              </div>
            </div>
            <div>
              <Landmark className="w-4 h-4 text-[#C5A568] mb-2" />
              <div className="text-sm font-semibold text-white">Payment-Gated</div>
              <div className="text-xs text-white/70 mt-1">
                S1–S4 &amp; delivery gates verified at UI and database layers.
              </div>
            </div>
            <div>
              <FileCheck2 className="w-4 h-4 text-[#FF6418] mb-2" />
              <div className="text-sm font-semibold text-white">Immutable Audit</div>
              <div className="text-xs text-white/70 mt-1">
                Every workflow step, correction, and receipt permanently logged.
              </div>
            </div>
          </div>
        </div>

        <div className="relative z-10 text-xs text-white/60 flex items-center justify-between gap-4">
          <span>BRANDEX NEXUS CMS 2.0</span>
          <span>Secure Workspace</span>
        </div>
      </div>

      {/* Right Sign-In Column */}
      <div className="lg:col-span-5 flex items-center justify-center p-8 sm:p-12 lg:p-16 bg-[var(--surface)]">
        <div className="w-full max-w-sm">
          <div className="mb-8">
            <h2 className="font-display text-2xl font-bold tracking-tight text-[var(--ink)]">
              Workspace Sign In
            </h2>
            <p className="text-sm text-[var(--ink-muted)] mt-2 leading-relaxed">
              Sign in with your verified Google account to access the Brandex Nexus command center.
            </p>
          </div>

          <div className="mb-3 flex items-center justify-between gap-2 text-[11px] font-medium text-[var(--ink-muted)]">
            <span>BRANDEX NEXUS CMS 2.0</span>
            <span className="font-mono text-[#351354] dark:text-[#C5A568]">{runtimeLabel}</span>
          </div>

          {combinedError && (
            <div className="mb-5 p-3.5 rounded-lg border border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/50 text-xs text-red-700 dark:text-red-300 leading-relaxed">
              {combinedError}
            </div>
          )}

          {!configLoading && configError && (
            <div className="mb-5 p-3.5 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-xs text-amber-900 dark:text-amber-200 space-y-1.5">
              <div className="font-semibold">Backend API unreachable ({runtimeLabel})</div>
              <p className="leading-relaxed">{configError}</p>
            </div>
          )}

          {configLoading || loading ? (
            <div className="w-full inline-flex items-center justify-center gap-2.5 px-5 py-3.5 rounded-lg bg-[#351354] dark:bg-[#FF6418] text-white font-semibold text-sm">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>{loading ? 'Verifying Google account...' : 'Initializing sign-in...'}</span>
            </div>
          ) : !apiReachable ? (
            <div className="p-4 rounded-lg border border-red-300 dark:border-red-800 bg-red-50/70 dark:bg-red-950/40 text-xs text-red-800 dark:text-red-200 space-y-1.5">
              <div className="font-semibold">Sign-in paused — API endpoint unavailable</div>
              <p className="leading-relaxed">
                Google account selection works, but sign-in cannot be verified until this origin can reach{' '}
                <code className="font-mono">/api/auth/config</code> and <code className="font-mono">/api/me</code>.
                For cross-origin preview, set <code className="font-mono">VITE_API_BASE_URL</code> and include this
                origin in server <code className="font-mono">ALLOWED_ORIGINS</code>.
              </p>
            </div>
          ) : googleClientId ? (
            <div className="space-y-3">
              <div ref={btnContainerRef} className="min-h-[44px] flex items-center justify-center" />
              {!scriptReady && !scriptError && (
                <div className="text-center text-xs text-[var(--ink-muted)]">
                  Loading Google Sign-In...
                </div>
              )}
            </div>
          ) : (
            <div className="p-4 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-xs text-amber-900 dark:text-amber-200 space-y-1.5">
              <div className="font-semibold">Google Sign-In configuration pending</div>
              <p className="leading-relaxed">
                Set <code className="font-mono">GOOGLE_CLIENT_ID</code> in server environment variables
                with <code className="font-mono">https://br-nexus-cms.vercel.app</code> and{' '}
                <code className="font-mono">https://br-nexus.ai.studio</code> registered as authorized
                JavaScript origins.
              </p>
            </div>
          )}

          <div className="mt-8 pt-6 border-t border-[var(--line)] space-y-3 text-xs text-[var(--ink-muted)]">
            <div className="flex items-start gap-2.5">
              <ShieldCheck className="w-4 h-4 text-[#C5A568] shrink-0 mt-0.5" />
              <p className="leading-relaxed">
                Protected by server-verified Google sign-in, role-based access control, and PostgreSQL
                transaction constraints. No REC or case opening charges are applied.
              </p>
            </div>
            <p className="text-[11px] opacity-80">
              Access is restricted to authorized Brandex workspace Google accounts. Viewer
              accounts receive read-only access unless upgraded by the CEO / Director.
            </p>
            <div className="pt-3 border-t border-[var(--line)]/70">
              <div className="font-display text-xs font-bold tracking-wide text-[var(--ink)]">
                EHTASHAM UD DIN SIDDIQUI
              </div>
              <div className="text-[11px] text-[var(--ink-muted)]">
                Advocate (IP Attorney) · BRANDEX LAW ASSOCIATE · CEO / DIRECTOR
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
