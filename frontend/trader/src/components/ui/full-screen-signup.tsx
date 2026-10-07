'use client';

import { useState, useEffect, useRef, useMemo, type FormEvent, type KeyboardEvent, type ClipboardEvent } from 'react';
import { useRouter } from 'next/navigation';
import Image from 'next/image';
import Link from 'next/link';
import {
  Eye, EyeOff, Loader2, X, Mail, Lock, ArrowRight, ShieldCheck,
  Globe2, Zap, Sparkles, AlertCircle, ChevronLeft,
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
  hero: string;
  eyebrow: string;
  title: string;
  subtitle: string;
  cta: string;
  switchPrompt: string;
  switchLink: string;
  switchHref: string;
}> = {
  signup: {
    hero: 'A Swiss-precision trading platform for serious investors.',
    eyebrow: 'Welcome to SwissCresta',
    title: 'Create your account',
    subtitle: 'Trade FX, indices, metals and crypto with bank-grade execution.',
    cta: 'Create account',
    switchPrompt: 'Already have an account?',
    switchLink: 'Sign in',
    switchHref: '/auth/login',
  },
  login: {
    hero: 'A Swiss-precision trading platform for serious investors.',
    eyebrow: 'Welcome back',
    title: 'Sign in to SwissCresta',
    subtitle: 'Access your portfolio, positions and watchlists.',
    cta: 'Sign in',
    switchPrompt: "Don't have an account yet?",
    switchLink: 'Create one',
    switchHref: '/auth/register',
  },
};

const TRUST_ITEMS: Array<{ icon: React.ElementType; title: string; sub: string }> = [
  { icon: ShieldCheck, title: 'Bank-grade security', sub: 'TLS 1.3 · 2FA · segregated funds' },
  { icon: Zap,         title: 'Institutional execution', sub: 'Sub-20 ms matching, deep liquidity' },
  { icon: Globe2,      title: 'Global multi-asset', sub: 'FX · indices · metals · crypto' },
];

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
  // Persistent form-level banner shown above the submit button.
  // Separate from `errors` (which anchors to individual fields) and from the
  // 2.5 s toast — the user complained that wrong-password / no-account
  // failures left no visible explanation after the toast cleared. Cleared
  // when they edit email or password.
  const [formError, setFormError] = useState<{ msg: string; hint?: 'no_account' | 'oauth_only' } | null>(null);
  const [capsOn, setCapsOn] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [step, setStep] = useState<SignupStep>('credentials');
  // IB referral code from the signup link (?ref=CODE). Captured on mount so
  // it survives the credentials → OTP step transition, then sent to
  // /auth/register/start where the backend stages it and attributes the
  // referral on verify. Without this the IB never gets credited.
  const [referralCode, setReferralCode] = useState<string | null>(null);
  const brand = useBrandDisplay();
  // White-label tenants get their own name in every piece of copy and
  // a neutral hero line (the platform's Swiss-precision pitch is
  // SwissCresta marketing, not theirs).
  const copy = useMemo(() => (brand.isWhiteLabel
    ? {
        ...COPY[mode],
        hero: 'A professional multi-asset trading platform.',
        eyebrow: mode === 'signup' ? `Welcome to ${brand.name}` : 'Welcome back',
        title: mode === 'signup' ? 'Create your account' : `Sign in to ${brand.name}`,
      }
    : COPY[mode]), [brand.isWhiteLabel, brand.name, mode]);

  useEffect(() => {
    try {
      const ref = new URLSearchParams(window.location.search).get('ref');
      if (ref && ref.trim()) setReferralCode(ref.trim());
    } catch {
      /* no query string / SSR guard — ignore */
    }
  }, []);

  const submitCredentials = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    // In-flight guard: a double-click fires two submit events before React
    // re-renders the disabled button — without this the OTP email went out
    // twice on registration.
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

      // signup: stage the registration in Redis and send an OTP. The
      // `users` row + auth cookies are NOT created here — that happens
      // only after the OTP is verified in submitOtp(). If the user
      // typo'd their email, they can hit the X / "Use a different
      // email" button and the pending entry expires harmlessly.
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
      // Backend keeps wrong-password and no-such-account indistinguishable
      // (D5 enumeration guard) — both come back as 401 "Invalid credentials".
      // Rewrite that into something a user can act on, and surface a
      // "create one" hint since we can't tell them which it was.
      if (mode === 'login') {
        if (status === 401 || /invalid credentials/i.test(raw)) {
          const msg = 'Incorrect email or password. If you don’t have an account yet, create one below.';
          setFormError({ msg, hint: 'no_account' });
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
        // D2: the server requires the staged password when the pending
        // signup was contested (someone else re-started it); always sending
        // it keeps the legitimate user's flow seamless.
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

  /** Back out of the OTP step. If the user already typed the emailed code
   *  the server drops the pending registration immediately (cancel needs
   *  the code — D2); otherwise the Redis entry simply expires in 10
   *  minutes. Returns to the credentials form so the user can fix a typo.
   *  Errors are swallowed — the Redis key will expire anyway. */
  const cancelPendingRegistration = async () => {
    const normalizedEmail = email.trim().toLowerCase();
    const typedCode = otp.replace(/\D/g, '');
    if (normalizedEmail && typedCode.length === 6) {
      try {
        await api.post('/auth/register/cancel', { email: normalizedEmail, otp: typedCode });
      } catch {
        /* ignore — TTL will handle it */
      }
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
    <div
      className="min-h-screen w-full relative overflow-hidden flex items-center justify-center p-4 md:p-6"
      style={{
        background:
          'radial-gradient(1200px 600px at 15% 0%, rgba(233,78,27,0.14), transparent 60%),' +
          'radial-gradient(900px 500px at 85% 100%, rgba(233,78,27,0.08), transparent 55%),' +
          '#0A0A0A',
      }}
    >
      {/* Soft grid texture behind everything */}
      <div
        aria-hidden
        className="absolute inset-0 opacity-[0.035] pointer-events-none"
        style={{
          backgroundImage:
            'linear-gradient(rgba(255,255,255,0.6) 1px, transparent 1px),' +
            'linear-gradient(90deg, rgba(255,255,255,0.6) 1px, transparent 1px)',
          backgroundSize: '48px 48px',
        }}
      />

      <div className="w-full max-w-6xl relative z-10 rounded-2xl md:rounded-3xl overflow-hidden flex flex-col md:flex-row shadow-[0_30px_80px_-20px_rgba(0,0,0,0.6)] ring-1 ring-white/10 backdrop-blur-xl">
        {/* ────────────── Left hero panel ────────────── */}
        <div className="relative md:w-[46%] p-6 md:p-10 overflow-hidden text-white bg-gradient-to-br from-[#141414] via-[#0F0F0F] to-[#1A1A1A] flex flex-col justify-between min-h-[14rem] md:min-h-[42rem]">
          {/* Decorative blurred orange glow */}
          <div
            aria-hidden
            className="absolute -top-24 -right-24 w-80 h-80 rounded-full"
            style={{ background: 'radial-gradient(closest-side, rgba(233,78,27,0.45), transparent 70%)' }}
          />
          <div
            aria-hidden
            className="absolute -bottom-24 -left-20 w-72 h-72 rounded-full"
            style={{ background: 'radial-gradient(closest-side, rgba(233,78,27,0.22), transparent 70%)' }}
          />

          <div className="relative z-10 flex items-center justify-between gap-4">
            <Link
              href="/"
              aria-label={`${brand.name} home`}
              className="inline-flex items-center self-start bg-white rounded-lg px-3 py-1.5"
            >
              {brand.isWhiteLabel ? (
                brand.logoUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={brand.logoUrl}
                    alt={brand.name}
                    className="h-7 md:h-8 w-auto max-w-[180px] object-contain"
                  />
                ) : (
                  <span className="font-bold tracking-tight text-base md:text-lg text-[#0A0A0A] select-none">
                    {brand.name}
                  </span>
                )
              ) : (
                <Image
                  src="/marketing/swisscresta-logo.png"
                  alt="SwissCresta"
                  width={220}
                  height={48}
                  priority
                  className="h-7 md:h-8 w-auto"
                />
              )}
            </Link>
            <Link
              href="/"
              className="hidden md:inline-flex items-center gap-1 text-xs text-white/60 hover:text-white transition-colors"
            >
              <ChevronLeft className="h-3.5 w-3.5" /> Back to home
            </Link>
          </div>

          <div className="relative z-10 mt-8 md:mt-16">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/5 ring-1 ring-white/10 text-xs text-white/80 mb-5">
              <Sparkles className="h-3.5 w-3.5 text-[#E94E1B]" />
              <span>Trusted by 50,000+ traders worldwide</span>
            </div>
            <h1 className="text-2xl md:text-4xl font-semibold leading-tight tracking-tight">
              {copy.hero}
            </h1>
            <p className="hidden md:block mt-4 text-sm md:text-base text-white/70 max-w-md">
              One account to trade global markets. Instant deposits, transparent
              pricing, and tools built for serious investors.
            </p>
          </div>

          <ul className="hidden md:flex relative z-10 flex-col gap-3 mt-10">
            {TRUST_ITEMS.map(({ icon: Icon, title, sub }) => (
              <li key={title} className="flex items-start gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white/5 ring-1 ring-white/10">
                  <Icon className="h-4 w-4 text-[#E94E1B]" />
                </span>
                <div>
                  <p className="text-sm font-medium text-white">{title}</p>
                  <p className="text-xs text-white/55">{sub}</p>
                </div>
              </li>
            ))}
          </ul>

          <p className="hidden md:block relative z-10 mt-10 text-[11px] text-white/40">
            Trading in leveraged products carries risk and can result in losses that exceed deposits.
          </p>
        </div>

        {/* ────────────── Right form panel ────────────── */}
        <div className="relative md:w-[54%] p-6 md:p-12 bg-white text-[#0A0A0A] flex flex-col">
          {step === 'credentials' && (
            <>
              <div className="mb-7 md:mb-9">
                <p className="text-xs uppercase tracking-[0.14em] text-[#E94E1B] font-semibold mb-2.5">
                  {copy.eyebrow}
                </p>
                <h2 className="text-2xl md:text-3xl font-semibold tracking-tight">{copy.title}</h2>
                <p className="mt-2 text-sm text-[#5B5B5B]">{copy.subtitle}</p>
              </div>

              <form className="flex flex-col gap-4" onSubmit={submitCredentials} noValidate>
                <Field
                  id="email"
                  label="Email"
                  type="email"
                  autoComplete="email"
                  placeholder="you@example.com"
                  icon={Mail}
                  value={email}
                  onChange={(v) => { setEmail(v); if (formError) setFormError(null); }}
                  error={errors.email}
                />

                <Field
                  id="password"
                  label={mode === 'signup' ? 'Create password' : 'Password'}
                  type="password"
                  revealable
                  autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                  placeholder={mode === 'signup' ? 'At least 8 characters' : 'Your password'}
                  icon={Lock}
                  value={password}
                  onChange={(v) => { setPassword(v); if (formError) setFormError(null); }}
                  onKeyDown={(e) => {
                    try { setCapsOn(e.getModifierState('CapsLock')); } catch { /* no-op */ }
                  }}
                  error={errors.password}
                  rightSlot={
                    mode === 'login' ? (
                      <Link
                        href="/auth/reset-password"
                        className="text-xs font-medium text-[#5B5B5B] hover:text-[#E94E1B] transition-colors"
                      >
                        Forgot password?
                      </Link>
                    ) : null
                  }
                />

                {capsOn && (
                  <div className="-mt-2 flex items-center gap-1.5 text-xs text-amber-700">
                    <AlertCircle className="h-3.5 w-3.5" />
                    Caps Lock is on.
                  </div>
                )}

                {mode === 'signup' && <PasswordStrengthMeter password={password} />}

                {/* Persistent form-level error banner. Stays visible until
                    the user edits a field — the toast only shows for 2.5 s,
                    which is not enough on a bad-password / no-account case. */}
                {formError && (
                  <div
                    role="alert"
                    aria-live="polite"
                    className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-700 flex gap-2"
                  >
                    <AlertCircle className="h-4 w-4 mt-0.5 shrink-0 text-red-600" />
                    <div className="flex-1">
                      <div>{formError.msg}</div>
                      {formError.hint === 'no_account' && mode === 'login' && (
                        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                          <Link
                            href="/auth/register"
                            className="font-medium text-red-800 underline underline-offset-2 hover:text-red-900 inline-flex items-center gap-1"
                          >
                            Open an account <ArrowRight className="h-3 w-3" />
                          </Link>
                          <span className="text-red-300">·</span>
                          <Link
                            href="/auth/reset-password"
                            className="font-medium text-red-800 underline underline-offset-2 hover:text-red-900"
                          >
                            Forgot password?
                          </Link>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {mode === 'signup' && (
                  <Field
                    id="confirm-password"
                    label="Confirm password"
                    type="password"
                    revealable
                    autoComplete="new-password"
                    placeholder="Re-type your password"
                    icon={Lock}
                    value={confirmPassword}
                    onChange={setConfirmPassword}
                    error={errors.confirmPassword}
                  />
                )}

                {mode === 'signup' && (
                  <p className="text-xs text-[#5B5B5B] leading-relaxed">
                    By creating an account you agree to our{' '}
                    <Link href="/terms" className="underline underline-offset-2 hover:text-[#0A0A0A]">Terms</Link>
                    {' '}and{' '}
                    <Link href="/privacy" className="underline underline-offset-2 hover:text-[#0A0A0A]">Privacy Policy</Link>.
                  </p>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="group w-full bg-[#E94E1B] hover:bg-[#C73E11] disabled:opacity-60 disabled:cursor-not-allowed text-white font-semibold py-3 px-4 rounded-xl transition-all inline-flex items-center justify-center gap-2 shadow-[0_8px_24px_-8px_rgba(233,78,27,0.5)] hover:shadow-[0_12px_28px_-8px_rgba(233,78,27,0.6)] mt-1"
                >
                  {submitting ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : null}
                  {submitting ? 'Please wait…' : copy.cta}
                  {!submitting && (
                    <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
                  )}
                </button>

                <div className="flex items-center gap-3 my-1">
                  <span className="flex-1 h-px bg-[#E5E5E5]" aria-hidden />
                  <span className="text-[11px] uppercase tracking-[0.14em] text-[#9A9A9A]">or</span>
                  <span className="flex-1 h-px bg-[#E5E5E5]" aria-hidden />
                </div>

                <button
                  type="button"
                  onClick={handleDemo}
                  disabled={submitting}
                  className="w-full bg-white hover:bg-[#FAFAFA] disabled:opacity-60 disabled:cursor-not-allowed border border-[#E5E5E5] text-[#0A0A0A] font-medium py-2.5 px-4 rounded-xl transition-colors inline-flex items-center justify-center gap-2"
                >
                  <Sparkles className="h-4 w-4 text-[#E94E1B]" />
                  Try with a demo account
                </button>

                <div className="text-center text-[#5B5B5B] text-sm mt-1">
                  {copy.switchPrompt}{' '}
                  <Link
                    href={copy.switchHref}
                    className="text-[#0A0A0A] font-semibold hover:text-[#E94E1B] transition-colors"
                  >
                    {copy.switchLink}
                  </Link>
                </div>
              </form>

              <div className="mt-auto pt-8 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-[11px] text-[#9A9A9A]">
                <span className="inline-flex items-center gap-1"><ShieldCheck className="h-3 w-3" /> 256-bit SSL</span>
                <span className="inline-flex items-center gap-1"><Lock className="h-3 w-3" /> GDPR compliant</span>
                <span className="inline-flex items-center gap-1"><Globe2 className="h-3 w-3" /> Global coverage</span>
              </div>
            </>
          )}

          {step === 'otp' && (
            <>
              {/* Prominent close — lets the user back out of the OTP
                  step if they typo'd their email. Wired to cancel the
                  pending registration server-side so the address is
                  freed immediately, then drops them back on the
                  credentials form with their previous email pre-filled
                  for quick editing. */}
              <button
                type="button"
                onClick={cancelPendingRegistration}
                aria-label="Close verification — use a different email"
                className="absolute top-4 right-4 z-10 inline-flex h-9 w-9 items-center justify-center rounded-full text-[#5B5B5B] hover:text-[#0A0A0A] hover:bg-[#F4F4F4] transition-colors"
              >
                <X className="h-5 w-5" />
              </button>

              <div className="mb-7">
                <p className="text-xs uppercase tracking-[0.14em] text-[#E94E1B] font-semibold mb-2.5">
                  Verify your email
                </p>
                <h2 className="text-2xl md:text-3xl font-semibold tracking-tight">Enter the code</h2>
                <p className="mt-2 text-sm text-[#5B5B5B]">
                  We sent a 6-digit code to{' '}
                  <span className="font-medium text-[#0A0A0A]">{email}</span>.
                </p>
              </div>

              <form className="flex flex-col gap-5" onSubmit={submitOtp} noValidate>
                <OtpBoxes
                  value={otp}
                  onChange={(v) => setOtp(v.replace(/\D/g, '').slice(0, 6))}
                  error={errors.otp}
                />

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full bg-[#E94E1B] hover:bg-[#C73E11] disabled:opacity-60 disabled:cursor-not-allowed text-white font-semibold py-3 px-4 rounded-xl transition-all inline-flex items-center justify-center gap-2 shadow-[0_8px_24px_-8px_rgba(233,78,27,0.5)]"
                >
                  {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                  {submitting ? 'Verifying…' : 'Verify and continue'}
                </button>

                <div className="flex items-center justify-between text-sm">
                  <button
                    type="button"
                    onClick={cancelPendingRegistration}
                    className="text-[#5B5B5B] hover:text-[#0A0A0A] transition-colors inline-flex items-center gap-1"
                  >
                    <ChevronLeft className="h-4 w-4" /> Use a different email
                  </button>
                  <button
                    type="button"
                    onClick={resendOtp}
                    disabled={submitting}
                    className="text-[#0A0A0A] font-semibold hover:text-[#E94E1B] disabled:text-[#9A9A9A] transition-colors"
                  >
                    Resend code
                  </button>
                </div>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

export default FullScreenSignup;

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
  /** Password fields: render an eye toggle that reveals/hides the value. */
  revealable?: boolean;
  /** Optional left-adornment icon component (lucide-react). */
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
        <label htmlFor={id} className="block text-sm font-medium text-[#0A0A0A]">
          {label}
        </label>
        {rightSlot}
      </div>
      <div className={`relative flex items-center rounded-xl border bg-white transition-colors focus-within:ring-2 focus-within:ring-[#E94E1B]/15 ${
        error ? 'border-red-400 focus-within:border-red-500' : 'border-[#E5E5E5] focus-within:border-[#E94E1B]'
      }`}>
        {Icon && (
          <span className="pl-3 pr-1 text-[#9A9A9A]">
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
          className={`text-sm w-full py-3 bg-transparent text-[#0A0A0A] placeholder:text-[#9A9A9A] focus:outline-none ${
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
            className="absolute inset-y-0 right-0 flex items-center px-3 text-[#9A9A9A] hover:text-[#0A0A0A] transition-colors"
          >
            {revealed ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          </button>
        )}
      </div>
      {error && (
        <p id={`${id}-error`} className="text-red-500 text-xs mt-1.5 flex items-center gap-1">
          <AlertCircle className="h-3 w-3" />
          {error}
        </p>
      )}
    </div>
  );
}

/* 6-digit OTP boxes. Visually six squares, but a single underlying value so
   pasting the whole code works and the server contract is unchanged. */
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
      // Clear this slot
      const chars = value.split('');
      chars[idx] = '';
      onChange(chars.join(''));
      return;
    }
    if (d.length > 1) {
      // Paste-into-single-box: let the paste handler route it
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
            className={`w-11 h-12 md:w-12 md:h-14 text-center text-lg md:text-xl font-semibold rounded-xl border bg-white text-[#0A0A0A] focus:outline-none transition-colors ${
              error ? 'border-red-400 focus:border-red-500' : 'border-[#E5E5E5] focus:border-[#E94E1B] focus:ring-2 focus:ring-[#E94E1B]/15'
            }`}
          />
        ))}
      </div>
      {error && (
        <p className="text-red-500 text-xs mt-2 flex items-center gap-1">
          <AlertCircle className="h-3 w-3" />
          {error}
        </p>
      )}
    </div>
  );
}

/* Live strength meter for the signup password: 4-segment bar coloured by
   score, the score label, and the specific unmet requirements. */
function PasswordStrengthMeter({ password }: { password: string }) {
  if (!password) return null;
  const s = scorePassword(password);
  const segColors = ['#EF4444', '#EF4444', '#F59E0B', '#84CC16', '#22C55E'];
  const color = segColors[s.score];
  return (
    <div className="-mt-2" aria-live="polite">
      <div className="flex items-center gap-1.5">
        {[1, 2, 3, 4].map((seg) => (
          <span
            key={seg}
            className="h-1 flex-1 rounded-full transition-colors"
            style={{ backgroundColor: s.score >= seg ? color : '#E5E5E5' }}
          />
        ))}
        <span className="text-xs ml-1 shrink-0 font-medium" style={{ color: s.score >= 2 ? color : '#EF4444' }}>
          {s.label}
        </span>
      </div>
      {s.issues.length > 0 && (
        <ul className="mt-1.5 space-y-0.5">
          {s.issues.map((issue) => (
            <li key={issue} className="text-xs text-[#9A9A9A] flex items-start gap-1.5">
              <span className="text-[#EF4444] leading-4">•</span>
              {issue}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
