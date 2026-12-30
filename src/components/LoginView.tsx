import { useState } from 'react';
import { ArrowRight, ShieldCheck, Sun, Moon, Scale, FileCheck2, Landmark } from 'lucide-react';
import { BrandMark } from './BrandMark';

const HERO_IMG = '/src/assets/images/brandex_signin_hero_1798568123316.jpg';

interface LoginViewProps {
  onSignIn: () => Promise<void>;
  loading: boolean;
  error: string | null;
  dark: boolean;
  onToggleTheme: () => void;
}

export function LoginView({ onSignIn, loading, error, dark, onToggleTheme }: LoginViewProps) {
  const [imgErr, setImgErr] = useState(false);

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
          <span>Isolated Development Environment</span>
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

          {error && (
            <div className="mb-5 p-3.5 rounded-lg border border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/50 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          <button
            type="button"
            onClick={onSignIn}
            disabled={loading}
            className="w-full inline-flex items-center justify-center gap-3 px-5 py-3.5 rounded-lg bg-[#351354] hover:bg-[#44196b] dark:bg-[#FF6418] dark:hover:bg-[#e55612] text-white font-semibold text-sm transition-colors disabled:opacity-60 cursor-pointer"
          >
            <span>{loading ? 'Connecting to workspace...' : 'Continue with Google'}</span>
            <ArrowRight className="w-4 h-4" />
          </button>

          <div className="mt-8 pt-6 border-t border-[var(--line)] space-y-3 text-xs text-[var(--ink-muted)]">
            <div className="flex items-start gap-2.5">
              <ShieldCheck className="w-4 h-4 text-[#C5A568] shrink-0 mt-0.5" />
              <p className="leading-relaxed">
                Protected by role-based access control and zero-trust database rules. No REC or
                case opening charges are applied.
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
