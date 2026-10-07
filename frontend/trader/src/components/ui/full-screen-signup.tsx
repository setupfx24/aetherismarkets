'use client';

import { useState, useEffect, useRef, useMemo, type FormEvent, type KeyboardEvent, type ClipboardEvent } from 'react';
import { useRouter } from 'next/navigation';
import Image from 'next/image';
import Link from 'next/link';
import {
  Eye, EyeOff, Loader2, X, Mail, Lock, ArrowRight,
  AlertCircle, ChevronLeft, TrendingUp, TrendingDown, Sparkles,
} from 'lucide-react';
import toast from 'react-hot-toast';

import { useAuthStore } from '@/stores/authStore';
import api from '@/lib/api/client';
import { scorePassword } from '@/lib/passwordStrength';
import { useBrandDisplay } from '@/components/providers/BrandingProvider';

type Mode = 'login' | 'signup';
type SignupStep = 'credentials' | 'otp';

interface FullScreenSignupProps {
  /** 'signup' renders the create-account form, 'login' renders the sign-in
   *  form against the same chrome. Defaults to 'signup'. */
  mode?: Mode;
}

const COPY: Record<Mode, {
  eyebrow: string;
  title: string;
  subtitle: string;
  cta: string;
  switchPrompt: string;
  switchLink: string;
  switchHref: string;
}> = {
  signup: {
    eyebrow: 'Open an account',
    title: 'Create your account',
    subtitle: 'Trade FX, indices, metals and crypto in minutes.',
    cta: 'Create account',
    switchPrompt: 'Already have an account?',
    switchLink: 'Sign in',
    switchHref: '/auth/login',
  },
  login: {
    eyebrow: 'Welcome back',
    title: 'Sign in to continue',
    subtitle: 'Access your portfolio, positions and watchlists.',
    cta: 'Sign in',
    switchPrompt: "Don't have an account yet?",
    switchLink: 'Open one',
    switchHref: '/auth/register',
  },
};

function isValidEmail(value: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

export const FullScreenSignup = ({ mode = 'signup' }: FullScreenSignupProps) => {
  const router = useRouter();
  const login = useAuthStore((s) => s.login);
  const demoLogin = useAuthStore((s) => s.demoLogin);
  const refreshUser = useAuthStore((s) => s.refreshUser);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [otp, setOtp] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<{ msg: string; hint?: 'no_account' | 'oauth_only' } | null>(null);
  const [capsOn, setCapsOn] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [step, setStep] = useState<SignupStep>('credentials');
  const [referralCode, setReferralCode] = useState<string | null>(null);
  const brand = useBrandDisplay();
  const copy = useMemo(() => (brand.isWhiteLabel
    ? {
        ...COPY[mode],
        title: mode === 'signup' ? 'Create your account' : `Sign in to ${brand.name}`,
      }
    : COPY[mode]), [brand.isWhiteLabel, brand.name, mode]);

  useEffect(() => {
    try {
      const ref = new URLSearchParams(window.location.search).get('ref');
      if (ref && ref.trim()) setReferralCode(ref.trim());
    } catch { /* SSR */ }
  }, []);

  const submitCredentials = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (submitting) return;
    const next: Record<string, string> = {};
    if (!isValidEmail(email)) next.email = 'Please enter a valid email address.';
    if (mode === 'signup') {
      const strength = scorePassword(password);
      if (!strength.ok) next.password = strength.issues[0] ?? 'Choose a stronger password.';
      if (confirmPassword !== password) next.confirmPassword = 'Passwords do not match.';
    } else if (password.length === 0) {
      next.password = 'Enter your password.';
    }
    setErrors(next);
    setFormError(null);
    if (Object.keys(next).length > 0) return;

    try {
      setSubmitting(true);
      const normalizedEmail = email.trim().toLowerCase();
      if (mode === 'login') {
        await login(normalizedEmail, password);
        router.push('/dashboard');
        return;
      }
      await api.post('/auth/register/start', {
        email: normalizedEmail,
        password,
        first_name: 'New',
        last_name: 'Trader',
        ...(referralCode ? { referral_code: referralCode } : {}),
      });
      toast.success('Verification code sent. Check your email.');
      setStep('otp');
    } catch (err) {
      const raw = err instanceof Error ? err.message : 'Something went wrong.';
      const status = (err as { status?: number } | null)?.status;
      if (mode === 'login') {
        if (status === 401 || /invalid credentials/i.test(raw)) {
          setFormError({
            msg: 'Incorrect email or password. If you don’t have an account yet, create one below.',
            hint: 'no_account',
          });
          toast.error('Incorrect email or password');
        } else if (/google sign-in/i.test(raw)) {
          setFormError({ msg: raw, hint: 'oauth_only' });
          toast.error(raw);
        } else {
          setFormError({ msg: raw });
          toast.error(raw);
        }
      } else {
        setFormError({ msg: raw });
        toast.error(raw);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const submitOtp = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (submitting) return;
    const code = otp.replace(/\D/g, '');
    if (code.length !== 6) {
      setErrors({ otp: 'Enter the 6-digit code.' });
      return;
    }
    setErrors({});
    try {
      setSubmitting(true);
      await api.post('/auth/register/verify', {
        email: email.trim().toLowerCase(),
        otp: code,
        password,
      });
      await refreshUser();
      toast.success(`Email verified. Welcome to ${brand.name}.`);
      router.push('/dashboard');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Invalid or expired code.';
      toast.error(msg);
      setErrors({ otp: msg });
    } finally {
      setSubmitting(false);
    }
  };

  const cancelPendingRegistration = async () => {
    const normalizedEmail = email.trim().toLowerCase();
    const typedCode = otp.replace(/\D/g, '');
    if (normalizedEmail && typedCode.length === 6) {
      try {
        await api.post('/auth/register/cancel', { email: normalizedEmail, otp: typedCode });
      } catch { /* TTL will clean up */ }
    }
    setOtp('');
    setErrors({});
    setStep('credentials');
  };

  const handleDemo = async () => {
    try {
      setSubmitting(true);
      await demoLogin();
      toast.success(`Demo account ready. Welcome to ${brand.name}.`);
      router.push('/dashboard');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not start a demo session.';
      setFormError({ msg });
      toast.error(msg);
    } finally {
      setSubmitting(false);
    }
  };

  const resendOtp = async () => {
    if (submitting) return;
    try {
      setSubmitting(true);
      await api.post('/auth/register/resend', { email: email.trim().toLowerCase() });
      toast.success('Code resent.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not send code.';
      toast.error(msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen w-full relative overflow-hidden bg-[#07090D] text-white">
      {/* Animated trading chart backdrop (SVG, pure CSS motion, lightweight) */}
      <ChartBackdrop />

      {/* Dark overlay for form legibility */}
      <div
        aria-hidden
        className="absolute inset-0 z-[1]"
        style={{
          background:
            'radial-gradient(1000px 600px at 50% 40%, rgba(7,9,13,0.55), rgba(7,9,13,0.92) 70%)',
        }}
      />

      {/* Top chrome: logo (link to home) */}
      <header className="relative z-10 flex items-center justify-between px-5 md:px-8 py-5">
        <Link href="/" aria-label={`${brand.name} home`} className="inline-flex items-center">
          {brand.isWhiteLabel ? (
            brand.logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={brand.logoUrl} alt={brand.name}
                   className="h-7 md:h-8 w-auto max-w-[180px] object-contain drop-shadow-[0_2px_8px_rgba(0,0,0,0.6)]" />
            ) : (
              <span className="font-bold tracking-tight text-base md:text-lg text-white select-none">
                {brand.name}
              </span>
            )
          ) : (
            <Image src="/marketing/swisscresta-logo.png" alt="SwissCresta"
                   width={220} height={48} priority
                   className="h-7 md:h-8 w-auto drop-shadow-[0_2px_8px_rgba(0,0,0,0.6)] bg-white/95 rounded-lg px-2.5 py-1" />
          )}
        </Link>
        <Link href="/"
              className="hidden md:inline-flex items-center gap-1 text-xs text-white/70 hover:text-white transition-colors">
          <ChevronLeft className="h-3.5 w-3.5" /> Back to home
        </Link>
      </header>

      {/* Centred glass card */}
      <main className="relative z-10 flex items-center justify-center px-4 pb-24 pt-4 md:pt-8">
        <div className="w-full max-w-[440px] rounded-2xl bg-[rgba(16,19,25,0.72)] backdrop-blur-xl ring-1 ring-white/10 shadow-[0_30px_80px_-20px_rgba(0,0,0,0.7)] p-6 md:p-8">
          {step === 'credentials' && (
            <>
              <div className="mb-6">
                <p className="text-[11px] uppercase tracking-[0.16em] text-[#E94E1B] font-semibold mb-2">
                  {copy.eyebrow}
                </p>
                <h1 className="text-2xl md:text-[26px] font-semibold tracking-tight text-white">
                  {copy.title}
                </h1>
                <p className="mt-1.5 text-sm text-white/60">{copy.subtitle}</p>
              </div>

              <form className="flex flex-col gap-4" onSubmit={submitCredentials} noValidate>
                <Field
                  id="email" label="Email" type="email" autoComplete="email"
                  placeholder="you@example.com" icon={Mail} value={email}
                  onChange={(v) => { setEmail(v); if (formError) setFormError(null); }}
                  error={errors.email}
                />

                <Field
                  id="password"
                  label={mode === 'signup' ? 'Create password' : 'Password'}
                  type="password" revealable
                  autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                  placeholder={mode === 'signup' ? 'At least 8 characters' : 'Your password'}
                  icon={Lock} value={password}
                  onChange={(v) => { setPassword(v); if (formError) setFormError(null); }}
                  onKeyDown={(e) => { try { setCapsOn(e.getModifierState('CapsLock')); } catch { /* no-op */ } }}
                  error={errors.password}
                  rightSlot={
                    mode === 'login' ? (
                      <Link href="/auth/reset-password"
                            className="text-xs font-medium text-white/60 hover:text-white transition-colors">
                        Forgot password?
                      </Link>
                    ) : null
                  }
                />

                {capsOn && (
                  <div className="-mt-2 flex items-center gap-1.5 text-xs text-amber-300">
                    <AlertCircle className="h-3.5 w-3.5" />
                    Caps Lock is on.
                  </div>
                )}

                {mode === 'signup' && <PasswordStrengthMeter password={password} />}

                {formError && (
                  <div role="alert" aria-live="polite"
                       className="rounded-xl border border-red-400/30 bg-red-500/10 px-3.5 py-3 text-sm text-red-200 flex gap-2">
                    <AlertCircle className="h-4 w-4 mt-0.5 shrink-0 text-red-300" />
                    <div className="flex-1">
                      <div>{formError.msg}</div>
                      {formError.hint === 'no_account' && mode === 'login' && (
                        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                          <Link href="/auth/register"
                                className="font-medium text-white underline underline-offset-2 hover:text-[#FFB08A] inline-flex items-center gap-1">
                            Open an account <ArrowRight className="h-3 w-3" />
                          </Link>
                          <span className="text-white/30">·</span>
                          <Link href="/auth/reset-password"
                                className="font-medium text-white underline underline-offset-2 hover:text-[#FFB08A]">
                            Forgot password?
                          </Link>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {mode === 'signup' && (
                  <Field
                    id="confirm-password" label="Confirm password" type="password" revealable
                    autoComplete="new-password" placeholder="Re-type your password"
                    icon={Lock} value={confirmPassword} onChange={setConfirmPassword}
                    error={errors.confirmPassword}
                  />
                )}

                {mode === 'signup' && (
                  <p className="text-xs text-white/50 leading-relaxed">
                    By creating an account you agree to our{' '}
                    <Link href="/terms" className="underline underline-offset-2 hover:text-white">Terms</Link>
                    {' '}and{' '}
                    <Link href="/privacy" className="underline underline-offset-2 hover:text-white">Privacy Policy</Link>.
                  </p>
                )}

                <button
                  type="submit" disabled={submitting}
                  className="group w-full bg-[#E94E1B] hover:bg-[#C73E11] disabled:opacity-60 disabled:cursor-not-allowed text-white font-semibold py-3 px-4 rounded-xl transition-all inline-flex items-center justify-center gap-2 shadow-[0_8px_24px_-8px_rgba(233,78,27,0.6)] hover:shadow-[0_12px_28px_-8px_rgba(233,78,27,0.7)] mt-1"
                >
                  {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                  {submitting ? 'Please wait…' : copy.cta}
                  {!submitting && <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />}
                </button>

                <div className="flex items-center gap-3 my-0.5">
                  <span className="flex-1 h-px bg-white/10" aria-hidden />
                  <span className="text-[10px] uppercase tracking-[0.16em] text-white/40">or</span>
                  <span className="flex-1 h-px bg-white/10" aria-hidden />
                </div>

                <button
                  type="button" onClick={handleDemo} disabled={submitting}
                  className="w-full bg-white/5 hover:bg-white/10 disabled:opacity-60 disabled:cursor-not-allowed border border-white/15 text-white font-medium py-2.5 px-4 rounded-xl transition-colors inline-flex items-center justify-center gap-2"
                >
                  <Sparkles className="h-4 w-4 text-[#E94E1B]" />
                  Try with a demo account
                </button>

                <div className="text-center text-white/60 text-sm mt-0.5">
                  {copy.switchPrompt}{' '}
                  <Link href={copy.switchHref}
                        className="text-white font-semibold hover:text-[#FFB08A] transition-colors">
                    {copy.switchLink}
                  </Link>
                </div>
              </form>
            </>
          )}

          {step === 'otp' && (
            <>
              <button
                type="button" onClick={cancelPendingRegistration}
                aria-label="Close verification — use a different email"
                className="absolute top-4 right-4 inline-flex h-9 w-9 items-center justify-center rounded-full text-white/60 hover:text-white hover:bg-white/10 transition-colors"
              >
                <X className="h-5 w-5" />
              </button>

              <div className="mb-6">
                <p className="text-[11px] uppercase tracking-[0.16em] text-[#E94E1B] font-semibold mb-2">
                  Verify your email
                </p>
                <h1 className="text-2xl md:text-[26px] font-semibold tracking-tight text-white">
                  Enter the 6-digit code
                </h1>
                <p className="mt-1.5 text-sm text-white/60">
                  We sent it to <span className="font-medium text-white">{email}</span>.
                </p>
              </div>

              <form className="flex flex-col gap-5" onSubmit={submitOtp} noValidate>
                <OtpBoxes value={otp} onChange={(v) => setOtp(v.replace(/\D/g, '').slice(0, 6))} error={errors.otp} />

                <button
                  type="submit" disabled={submitting}
                  className="w-full bg-[#E94E1B] hover:bg-[#C73E11] disabled:opacity-60 disabled:cursor-not-allowed text-white font-semibold py-3 px-4 rounded-xl transition-all inline-flex items-center justify-center gap-2 shadow-[0_8px_24px_-8px_rgba(233,78,27,0.6)]"
                >
                  {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                  {submitting ? 'Verifying…' : 'Verify and continue'}
                </button>

                <div className="flex items-center justify-between text-sm">
                  <button type="button" onClick={cancelPendingRegistration}
                          className="text-white/60 hover:text-white transition-colors inline-flex items-center gap-1">
                    <ChevronLeft className="h-4 w-4" /> Use a different email
                  </button>
                  <button type="button" onClick={resendOtp} disabled={submitting}
                          className="text-white font-semibold hover:text-[#FFB08A] disabled:text-white/40 transition-colors">
                    Resend code
                  </button>
                </div>
              </form>
            </>
          )}
        </div>
      </main>

      {/* Ticker strip at the bottom */}
      <TickerStrip />
    </div>
  );
};

export default FullScreenSignup;

/* ────────────────────────────────────────────────────────────────────── */
/*  Chart backdrop + ticker — pure SVG + CSS, no runtime data dependency  */
/* ────────────────────────────────────────────────────────────────────── */

/** Deterministic candlestick series so the SVG is server-rendered identically.
 *  Not real market data — this is only chrome. */
function makeSeries(n: number): Array<{ open: number; close: number; high: number; low: number }> {
  // Simple LCG for reproducibility
  let seed = 0x5a17c0de;
  const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 0xffffffff; };
  const out: Array<{ open: number; close: number; high: number; low: number }> = [];
  let price = 100;
  for (let i = 0; i < n; i++) {
    const drift = (rand() - 0.48) * 2.6;
    const open = price;
    const close = Math.max(60, Math.min(140, open + drift));
    const high = Math.max(open, close) + rand() * 1.6;
    const low = Math.min(open, close) - rand() * 1.6;
    out.push({ open, close, high, low });
    price = close;
  }
  return out;
}

function ChartBackdrop() {
  // 60 candles, 20 px wide → 1200 px wide. Repeated twice horizontally for
  // the pan loop. Height 420, baseline mid-canvas.
  const CANDLES = 60;
  const W_CANDLE = 20;
  const WIDTH = CANDLES * W_CANDLE;
  const HEIGHT = 420;
  const series = useMemo(() => makeSeries(CANDLES), []);

  const minP = Math.min(...series.map(c => c.low));
  const maxP = Math.max(...series.map(c => c.high));
  const yFor = (p: number) => {
    const padded = (maxP - minP) || 1;
    return HEIGHT - ((p - minP) / padded) * (HEIGHT - 40) - 20;
  };

  // Area under the close-price line, for the glow
  const areaPts = series.map((c, i) => `${i * W_CANDLE + W_CANDLE / 2},${yFor(c.close)}`).join(' ');
  const areaPath = `M0,${HEIGHT} L${areaPts.replace(/ /g, ' L')} L${WIDTH},${HEIGHT} Z`;
  const linePath = `M${areaPts.replace(/ /g, ' L')}`;

  return (
    <div aria-hidden className="absolute inset-0 z-0 overflow-hidden pointer-events-none">
      {/* Horizon grid */}
      <div
        className="absolute inset-0 opacity-[0.06]"
        style={{
          backgroundImage:
            'linear-gradient(rgba(255,255,255,0.9) 1px, transparent 1px),' +
            'linear-gradient(90deg, rgba(255,255,255,0.9) 1px, transparent 1px)',
          backgroundSize: '56px 56px',
        }}
      />
      {/* Chart layer — scaled & slowly panned */}
      <div className="absolute inset-0 flex items-center">
        <div className="chart-pan w-[200%] h-[65%] md:h-[75%] flex">
          <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className="h-full w-1/2" preserveAspectRatio="none">
            <defs>
              <linearGradient id="sc-area" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%"  stopColor="#E94E1B" stopOpacity="0.45" />
                <stop offset="60%" stopColor="#E94E1B" stopOpacity="0.08" />
                <stop offset="100%" stopColor="#E94E1B" stopOpacity="0" />
              </linearGradient>
            </defs>
            <path d={areaPath} fill="url(#sc-area)" />
            <path d={linePath} fill="none" stroke="#F58A60" strokeWidth="1.6" strokeLinejoin="round" opacity="0.9" />
            {series.map((c, i) => {
              const x = i * W_CANDLE + W_CANDLE / 2;
              const up = c.close >= c.open;
              const bodyTop = yFor(Math.max(c.open, c.close));
              const bodyBot = yFor(Math.min(c.open, c.close));
              const bodyH = Math.max(2, bodyBot - bodyTop);
              const color = up ? '#22C55E' : '#EF4444';
              return (
                <g key={i} opacity={0.72}>
                  <line x1={x} x2={x} y1={yFor(c.high)} y2={yFor(c.low)} stroke={color} strokeWidth="1.2" />
                  <rect x={x - 5} y={bodyTop} width={10} height={bodyH} fill={color} />
                </g>
              );
            })}
          </svg>
          {/* Second copy for seamless pan loop */}
          <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className="h-full w-1/2" preserveAspectRatio="none">
            <path d={areaPath} fill="url(#sc-area)" />
            <path d={linePath} fill="none" stroke="#F58A60" strokeWidth="1.6" strokeLinejoin="round" opacity="0.9" />
            {series.map((c, i) => {
              const x = i * W_CANDLE + W_CANDLE / 2;
              const up = c.close >= c.open;
              const bodyTop = yFor(Math.max(c.open, c.close));
              const bodyBot = yFor(Math.min(c.open, c.close));
              const bodyH = Math.max(2, bodyBot - bodyTop);
              const color = up ? '#22C55E' : '#EF4444';
              return (
                <g key={`b-${i}`} opacity={0.72}>
                  <line x1={x} x2={x} y1={yFor(c.high)} y2={yFor(c.low)} stroke={color} strokeWidth="1.2" />
                  <rect x={x - 5} y={bodyTop} width={10} height={bodyH} fill={color} />
                </g>
              );
            })}
          </svg>
        </div>
      </div>

      <style jsx>{`
        .chart-pan {
          animation: scPan 60s linear infinite;
          will-change: transform;
        }
        @keyframes scPan {
          from { transform: translateX(0); }
          to   { transform: translateX(-50%); }
        }
        @media (prefers-reduced-motion: reduce) {
          .chart-pan { animation: none; }
        }
      `}</style>
    </div>
  );
}

const TICKERS: Array<{ sym: string; px: string; chg: string; up: boolean }> = [
  { sym: 'EUR/USD', px: '1.08427', chg: '+0.12%', up: true },
  { sym: 'XAU/USD', px: '2,415.30', chg: '-0.34%', up: false },
  { sym: 'BTC/USD', px: '68,420.10', chg: '+1.84%', up: true },
  { sym: 'NAS100',  px: '19,842.5', chg: '+0.47%', up: true },
  { sym: 'GBP/JPY', px: '195.74',  chg: '-0.08%', up: false },
  { sym: 'ETH/USD', px: '3,541.22', chg: '+2.11%', up: true },
  { sym: 'USD/INR', px: '83.21',   chg: '+0.03%', up: true },
  { sym: 'SPX500',  px: '5,468.10', chg: '-0.11%', up: false },
  { sym: 'XAG/USD', px: '28.94',   chg: '+1.06%', up: true },
  { sym: 'USOIL',   px: '81.42',   chg: '-0.72%', up: false },
];

function TickerStrip() {
  return (
    <div aria-hidden className="absolute inset-x-0 bottom-0 z-10 border-t border-white/10 bg-[rgba(7,9,13,0.75)] backdrop-blur-md overflow-hidden">
      <div className="ticker-rail flex gap-10 whitespace-nowrap py-3 px-4 text-xs">
        {[...TICKERS, ...TICKERS].map((t, i) => (
          <span key={i} className="inline-flex items-center gap-2">
            <span className="text-white/70 font-medium">{t.sym}</span>
            <span className="text-white tabular-nums">{t.px}</span>
            <span className={`inline-flex items-center gap-0.5 tabular-nums ${t.up ? 'text-emerald-400' : 'text-red-400'}`}>
              {t.up ? <TrendingUp className="h-3 w-3" /> : <TrendingDown className="h-3 w-3" />}
              {t.chg}
            </span>
          </span>
        ))}
      </div>
      <style jsx>{`
        .ticker-rail {
          animation: scTicker 60s linear infinite;
          will-change: transform;
          width: max-content;
        }
        @keyframes scTicker {
          from { transform: translateX(0); }
          to   { transform: translateX(-50%); }
        }
        @media (prefers-reduced-motion: reduce) {
          .ticker-rail { animation: none; }
        }
      `}</style>
    </div>
  );
}

/* ────────────────────────────────────────────────────────────────────── */
/*  Form primitives                                                        */
/* ────────────────────────────────────────────────────────────────────── */

interface FieldProps {
  id: string;
  label: string;
  type: string;
  autoComplete?: string;
  inputMode?: React.HTMLAttributes<HTMLInputElement>['inputMode'];
  placeholder?: string;
  value: string;
  onChange: (next: string) => void;
  onKeyDown?: (e: KeyboardEvent<HTMLInputElement>) => void;
  error?: string;
  rightSlot?: React.ReactNode;
  maxLength?: number;
  revealable?: boolean;
  icon?: React.ElementType;
}

function Field({
  id, label, type, autoComplete, inputMode, placeholder,
  value, onChange, onKeyDown, error, rightSlot, maxLength, revealable, icon: Icon,
}: FieldProps) {
  const [revealed, setRevealed] = useState(false);
  const effectiveType = revealable && revealed ? 'text' : type;
  return (
    <div>
      <div className="flex items-center justify-between mb-1.5">
        <label htmlFor={id} className="block text-sm font-medium text-white">
          {label}
        </label>
        {rightSlot}
      </div>
      <div className={`relative flex items-center rounded-xl border bg-white/[0.04] transition-colors focus-within:ring-2 focus-within:ring-[#E94E1B]/25 ${
        error ? 'border-red-400/50 focus-within:border-red-400' : 'border-white/15 focus-within:border-[#E94E1B]/60'
      }`}>
        {Icon && (
          <span className="pl-3 pr-1 text-white/40">
            <Icon className="h-4 w-4" />
          </span>
        )}
        <input
          type={effectiveType}
          id={id}
          autoComplete={autoComplete}
          inputMode={inputMode}
          maxLength={maxLength}
          placeholder={placeholder}
          className={`text-sm w-full py-3 bg-transparent text-white placeholder:text-white/35 focus:outline-none ${
            Icon ? 'pl-2' : 'pl-3.5'
          } ${revealable ? 'pr-10' : 'pr-3.5'}`}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKeyDown}
          aria-invalid={!!error}
          aria-describedby={error ? `${id}-error` : undefined}
        />
        {revealable && (
          <button
            type="button"
            onClick={() => setRevealed((r) => !r)}
            tabIndex={-1}
            aria-label={revealed ? 'Hide password' : 'Show password'}
            className="absolute inset-y-0 right-0 flex items-center px-3 text-white/50 hover:text-white transition-colors"
          >
            {revealed ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          </button>
        )}
      </div>
      {error && (
        <p id={`${id}-error`} className="text-red-300 text-xs mt-1.5 flex items-center gap-1">
          <AlertCircle className="h-3 w-3" />
          {error}
        </p>
      )}
    </div>
  );
}

/* 6-digit OTP boxes. One underlying value — paste, Backspace, arrows all work. */
function OtpBoxes({
  value, onChange, error,
}: {
  value: string;
  onChange: (next: string) => void;
  error?: string;
}) {
  const refs = useRef<Array<HTMLInputElement | null>>([]);
  const digits = value.padEnd(6, ' ').slice(0, 6).split('');

  const focusAt = (idx: number) => {
    const target = refs.current[Math.max(0, Math.min(5, idx))];
    target?.focus();
    target?.select();
  };

  const handleChange = (idx: number, raw: string) => {
    const d = raw.replace(/\D/g, '');
    if (!d) {
      const chars = value.split('');
      chars[idx] = '';
      onChange(chars.join(''));
      return;
    }
    if (d.length > 1) {
      onChange((value + d).replace(/\D/g, '').slice(0, 6));
      focusAt(Math.min(5, idx + d.length));
      return;
    }
    const chars = value.padEnd(6, ' ').split('');
    chars[idx] = d;
    onChange(chars.join('').replace(/ /g, '').slice(0, 6));
    if (idx < 5) focusAt(idx + 1);
  };

  const handleKeyDown = (idx: number, e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !(digits[idx] ?? '').trim() && idx > 0) {
      e.preventDefault();
      const chars = value.split('');
      chars.splice(idx - 1, 1);
      onChange(chars.join(''));
      focusAt(idx - 1);
    } else if (e.key === 'ArrowLeft' && idx > 0) {
      e.preventDefault();
      focusAt(idx - 1);
    } else if (e.key === 'ArrowRight' && idx < 5) {
      e.preventDefault();
      focusAt(idx + 1);
    }
  };

  const handlePaste = (idx: number, e: ClipboardEvent<HTMLInputElement>) => {
    const txt = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
    if (!txt) return;
    e.preventDefault();
    onChange(txt);
    focusAt(Math.min(5, idx + txt.length - 1));
  };

  return (
    <div>
      <div className="flex gap-2 md:gap-3 justify-between" role="group" aria-label="Verification code">
        {digits.map((d, i) => (
          <input
            key={i}
            ref={(el) => { refs.current[i] = el; }}
            inputMode="numeric"
            autoComplete={i === 0 ? 'one-time-code' : 'off'}
            maxLength={1}
            value={d.trim()}
            onChange={(e) => handleChange(i, e.target.value)}
            onKeyDown={(e) => handleKeyDown(i, e)}
            onPaste={(e) => handlePaste(i, e)}
            aria-label={`Digit ${i + 1} of 6`}
            aria-invalid={!!error}
            className={`w-11 h-12 md:w-12 md:h-14 text-center text-lg md:text-xl font-semibold rounded-xl border bg-white/[0.04] text-white focus:outline-none transition-colors ${
              error ? 'border-red-400/50 focus:border-red-400' : 'border-white/15 focus:border-[#E94E1B]/60 focus:ring-2 focus:ring-[#E94E1B]/25'
            }`}
          />
        ))}
      </div>
      {error && (
        <p className="text-red-300 text-xs mt-2 flex items-center gap-1">
          <AlertCircle className="h-3 w-3" />
          {error}
        </p>
      )}
    </div>
  );
}

/* Live strength meter for the signup password. */
function PasswordStrengthMeter({ password }: { password: string }) {
  if (!password) return null;
  const s = scorePassword(password);
  const segColors = ['#EF4444', '#EF4444', '#F59E0B', '#84CC16', '#22C55E'];
  const color = segColors[s.score];
  return (
    <div className="-mt-2" aria-live="polite">
      <div className="flex items-center gap-1.5">
        {[1, 2, 3, 4].map((seg) => (
          <span key={seg} className="h-1 flex-1 rounded-full transition-colors"
                style={{ backgroundColor: s.score >= seg ? color : 'rgba(255,255,255,0.12)' }} />
        ))}
        <span className="text-xs ml-1 shrink-0 font-medium"
              style={{ color: s.score >= 2 ? color : '#F87171' }}>
          {s.label}
        </span>
      </div>
      {s.issues.length > 0 && (
        <ul className="mt-1.5 space-y-0.5">
          {s.issues.map((issue) => (
            <li key={issue} className="text-xs text-white/50 flex items-start gap-1.5">
              <span className="text-red-400 leading-4">•</span>
              {issue}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
