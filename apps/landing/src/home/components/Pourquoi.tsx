'use client';

import Link from 'next/link';
import { motion } from 'framer-motion';
import {
  ChevronRight, CreditCard, Droplets, Globe, LayoutDashboard, Monitor, Plug, ScanFace, Smartphone, Users,
} from 'lucide-react';
import { REWARDS, SIGNUP_HREF, WHY_US } from '../data';
import { BRAND_NAME } from '@/lib/brand';

/**
 * "Why brokers and prop firms build with us" — the reference's bento of
 * benefit cards ("Why traders prefer …"). Every claim is one of the six
 * WHY_US entries plus the white-label offer (REWARDS); each card carries a
 * small visual drawn in code instead of a stock illustration.
 */

const why = (title: string) => WHY_US.find((w) => w.title === title) ?? WHY_US[0];

const reveal = (i: number) => ({
  initial: { opacity: 0, y: 30 },
  whileInView: { opacity: 1, y: 0 },
  viewport: { once: true, amount: 0.25 },
  transition: { duration: 0.7, delay: 0.06 * i, ease: [0.22, 1, 0.36, 1] as const },
});

function CardText({ title, body, center = false }: { title: string; body: string; center?: boolean }) {
  return (
    <div className={center ? 'text-center' : ''}>
      <h3 className="text-[clamp(1.35rem,1.1rem+0.8vw,1.75rem)] font-medium leading-[1.12] tracking-[-0.03em] text-white">{title}</h3>
      <p className={`mt-2 text-[15px] leading-relaxed ${center ? 'mx-auto max-w-[40ch]' : 'max-w-[40ch]'}`} style={{ color: 'rgba(255,255,255,0.58)' }}>{body}</p>
    </div>
  );
}

/** Kickoff → build → live, filling as it scrolls in. */
function LaunchTrack() {
  const steps = ['Kickoff', 'Build & brand', 'Live'];
  return (
    <div className="relative mt-8 rounded-2xl bg-black/40 p-5 ring-1 ring-white/[0.06]">
      <div className="flex justify-between text-[12px] text-white/50">
        {steps.map((s) => <span key={s}>{s}</span>)}
      </div>
      <div className="ae-progress mt-3">
        <motion.span initial={{ scaleX: 0 }} whileInView={{ scaleX: 1 }} viewport={{ once: true }} transition={{ duration: 1.6, ease: [0.22, 1, 0.36, 1], delay: 0.2 }} />
      </div>
      <div className="mt-4 flex items-end justify-between">
        <span className="text-[34px] font-medium leading-none tracking-[-0.04em] text-white">Weeks</span>
        <span className="text-[13px] text-white/45">not quarters</span>
      </div>
    </div>
  );
}

/** A login screen re-skinned in a client's colours. */
function BrandMock() {
  const swatches = ['#5ef03c', '#4f8bff', '#b48cff', '#ffcf4d', '#ffffff'];
  return (
    <div className="relative mt-8 overflow-hidden rounded-2xl bg-black/50 ring-1 ring-white/[0.08]">
      <div className="flex items-center gap-2 border-b border-white/[0.06] px-4 py-2.5">
        <span className="flex gap-1.5">{[0, 1, 2].map((i) => <span key={i} className="size-2 rounded-full bg-white/20" />)}</span>
        <span className="ml-2 flex-1 truncate rounded-md bg-white/[0.06] px-2.5 py-1 font-mono text-[11px] text-white/55">trade.yourbrand.com</span>
      </div>
      <div className="flex items-center gap-4 p-4">
        <span className="grid size-12 shrink-0 place-items-center rounded-xl border border-dashed border-white/25 text-[10px] font-semibold tracking-wider text-white/60">LOGO</span>
        <div className="flex-1">
          <div className="h-2.5 w-28 rounded-full bg-white/25" />
          <div className="mt-2 h-2 w-40 rounded-full bg-white/10" />
        </div>
      </div>
      <div className="flex items-center justify-between px-4 pb-4">
        <div className="flex gap-1.5">
          {swatches.map((c, i) => (
            <motion.span
              key={c}
              initial={{ scale: 0 }}
              whileInView={{ scale: 1 }}
              viewport={{ once: true }}
              transition={{ delay: 0.3 + i * 0.07, type: 'spring', stiffness: 300, damping: 18 }}
              className="size-5 rounded-full ring-2 ring-black"
              style={{ background: c, boxShadow: i === 0 ? '0 0 12px rgba(94,240,60,0.8)' : undefined }}
            />
          ))}
        </div>
        <span className="rounded-lg px-3 py-1.5 text-[12px] font-semibold text-black" style={{ background: 'var(--mk-grad)' }}>Sign in</span>
      </div>
    </div>
  );
}

/** Web, mobile, desktop and the back office — one account model. */
function Surfaces() {
  const items = [
    { Icon: Globe, label: 'Web', cls: '' },
    { Icon: Smartphone, label: 'Mobile', cls: 'ae-gem--blue' },
    { Icon: Monitor, label: 'Desktop', cls: 'ae-gem--violet' },
    { Icon: LayoutDashboard, label: 'Back office', cls: 'ae-gem--gold' },
  ];
  return (
    <div className="mt-8">
      <div className="grid grid-cols-4 gap-2">
        {items.map(({ Icon, label, cls }, i) => (
          <motion.div
            key={label}
            initial={{ opacity: 0, y: 16 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            transition={{ delay: 0.15 + i * 0.08, duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
            className="flex flex-col items-center gap-2.5"
          >
            <span className={`ae-gem ${cls}`} style={{ ['--gem-size' as string]: 'clamp(48px, 5vw, 64px)' }}><Icon size={24} strokeWidth={2.1} /></span>
            <span className="text-[12px] text-white/55">{label}</span>
          </motion.div>
        ))}
      </div>
      <div className="ae-progress mt-6">
        <motion.span initial={{ scaleX: 0 }} whileInView={{ scaleX: 1 }} viewport={{ once: true }} transition={{ duration: 1.4, ease: [0.22, 1, 0.36, 1], delay: 0.3 }} />
      </div>
      <div className="mt-2 text-center text-[12px] text-white/45">One login</div>
    </div>
  );
}

/** Margin-level gauge with the server-side controls it drives. */
function RiskGauge() {
  const r = 78;
  const c = Math.PI * r;
  return (
    <div className="mt-6 flex flex-col items-center">
      <svg viewBox="0 0 200 116" className="w-full max-w-[260px]" aria-hidden>
        <defs>
          <linearGradient id="ae-gauge" x1="0" x2="1">
            <stop offset="0" stopColor="#00ffb2" />
            <stop offset="1" stopColor="#3dff00" />
          </linearGradient>
        </defs>
        <path d={`M ${100 - r} 104 A ${r} ${r} 0 0 1 ${100 + r} 104`} fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth="16" strokeLinecap="round" />
        <motion.path
          d={`M ${100 - r} 104 A ${r} ${r} 0 0 1 ${100 + r} 104`}
          fill="none"
          stroke="url(#ae-gauge)"
          strokeWidth="16"
          strokeLinecap="round"
          strokeDasharray={c}
          initial={{ strokeDashoffset: c }}
          whileInView={{ strokeDashoffset: c * 0.28 }}
          viewport={{ once: true }}
          transition={{ duration: 1.6, ease: [0.22, 1, 0.36, 1], delay: 0.2 }}
          style={{ filter: 'drop-shadow(0 0 8px rgba(46,255,110,0.6))' }}
        />
        <text x="100" y="92" textAnchor="middle" fill="#fff" fontSize="26" fontWeight="500" letterSpacing="-1">Margin</text>
        <text x="100" y="110" textAnchor="middle" fill="rgba(255,255,255,0.45)" fontSize="11">monitored server-side</text>
      </svg>
      <div className="mt-4 flex flex-wrap justify-center gap-1.5">
        {['Margin call', 'Stop-out', 'SL / TP'].map((t) => (
          <span key={t} className="rounded-lg bg-white/[0.07] px-2.5 py-1 text-[12px] text-white/70 ring-1 ring-white/[0.06]">{t}</span>
        ))}
      </div>
    </div>
  );
}

/** Integration tiles laid on a tilted plane, as the reference's strategy icons. */
function IntegrationTiles() {
  const tiles = [
    { Icon: CreditCard, label: 'Payments' },
    { Icon: ScanFace, label: 'KYC / AML' },
    { Icon: Droplets, label: 'Liquidity' },
    { Icon: Users, label: 'CRM' },
    { Icon: Plug, label: 'APIs' },
    { Icon: CreditCard, label: 'PSPs' },
  ];
  return (
    <div className="relative mt-6 h-[200px] overflow-hidden [mask-image:linear-gradient(180deg,#000_55%,transparent)]">
      <div className="absolute inset-x-0 top-2 grid grid-cols-3 gap-3 px-2" style={{ transform: 'perspective(700px) rotateX(28deg)', transformOrigin: '50% 0%' }}>
        {tiles.map(({ Icon, label }, i) => (
          <motion.div
            key={label}
            initial={{ opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            transition={{ delay: 0.1 + i * 0.06, duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
            className="flex flex-col items-center gap-2 rounded-2xl py-4"
            style={{ background: 'linear-gradient(180deg,#262626 0%,#141414 100%)', boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.12), 0 14px 24px -10px rgba(0,0,0,0.9)' }}
          >
            <Icon size={22} className="text-[#5ef03c]" style={{ filter: 'drop-shadow(0 0 6px rgba(94,240,60,0.6))' }} />
            <span className="text-[12px] text-white/70">{label}</span>
          </motion.div>
        ))}
      </div>
    </div>
  );
}

export function Pourquoi() {
  const fast = why('Delivered fast');
  const brand = why('Your brand, our engine');
  const inhouse = why('Built in-house');
  const surfaces = why('Every surface, one login');
  const risk = why('Risk engine included');
  const integrations = why('Integrations that fit');
  const offer = REWARDS[0];

  return (
    <section id="why-choose" className="mk-section relative">
      <div className="mk-container">
        <motion.div {...reveal(0)} className="mx-auto flex max-w-3xl flex-col items-center gap-5 text-center">
          <span className="mk-kicker">Why Choose {BRAND_NAME}</span>
          <h2 className="ae-title">Why brokers and prop firms <span className="mk-accent-text">build with us</span></h2>
          <p className="ae-sub max-w-[58ch]">
            In-house engineering, fast delivery and a platform branded entirely as yours — the things that matter when you launch a trading business.
          </p>
        </motion.div>

        <div className="mt-[clamp(2.5rem,2rem+2vw,4rem)] grid grid-cols-1 gap-4 md:grid-cols-2">
          <motion.div {...reveal(0)} className="ae-card flex flex-col p-7 md:p-9">
            <CardText title={fast.title} body={fast.body} />
            <LaunchTrack />
          </motion.div>

          <motion.div {...reveal(1)} className="ae-card flex flex-col p-7 md:p-9">
            <CardText title={brand.title} body={brand.body} />
            <BrandMock />
          </motion.div>

          {/* The statement card — the reference's "$1 minimum trade amount". */}
          <motion.div {...reveal(0)} className="ae-card relative flex min-h-[340px] flex-col items-center justify-center overflow-hidden p-8 md:col-span-2 md:min-h-[400px]">
            <div aria-hidden className="absolute inset-0" style={{ perspective: '900px' }}>
              <div className="ae-ring" style={{ width: 'min(760px, 120%)', left: '50%', top: '50%', marginLeft: 'calc(min(760px, 120%) / -2)', marginTop: 'calc(min(760px, 120%) / -2)' }} />
            </div>
            <div aria-hidden className="ae-spot" style={{ top: '20%', width: '60%', height: '60%', opacity: 0.25 }} />
            <div className="relative text-center">
              <h3 className="ae-title-xl">
                Built <span className="mk-accent-text">in-house</span>
              </h3>
              <p className="mx-auto mt-4 max-w-[44ch] text-[17px] leading-relaxed text-white/65">{inhouse.body}</p>
            </div>
          </motion.div>

          <motion.div {...reveal(0)} className="ae-card flex flex-col p-7 md:p-9">
            <CardText title={surfaces.title} body={surfaces.body} />
            <Surfaces />
          </motion.div>

          <motion.div {...reveal(1)} className="ae-card flex flex-col p-7 md:p-9">
            <CardText title={risk.title} body={risk.body} />
            <RiskGauge />
          </motion.div>

          <motion.div {...reveal(0)} className="ae-card flex flex-col p-7 md:p-9">
            <CardText title={integrations.title} body={integrations.body} />
            <IntegrationTiles />
          </motion.div>

          {offer && (
            <motion.div {...reveal(1)} className="h-full">
              <Link href={offer.href} className="ae-card ae-card--green group flex h-full min-h-[360px] flex-col justify-between p-7 md:p-9">
                <span className="w-fit rounded-full bg-black/15 px-3 py-1 text-[12px] font-semibold text-black/75">White label</span>
                <div>
                  <h3 className="text-[clamp(1.9rem,1.4rem+1.6vw,2.6rem)] font-medium leading-[1.04] tracking-[-0.04em] text-black">{offer.title}</h3>
                  <p className="mt-3 max-w-[40ch] text-[16px] leading-relaxed text-black/70">{offer.body}</p>
                  <span className="mt-5 inline-flex items-center gap-1 text-[15px] font-semibold text-black transition-[gap] group-hover:gap-2">
                    Learn more <ChevronRight size={17} />
                  </span>
                </div>
              </Link>
            </motion.div>
          )}
        </div>

        <motion.div {...reveal(0)} className="mt-10 flex flex-wrap items-center justify-center gap-3">
          <Link href={SIGNUP_HREF} className="mk-btn mk-btn--primary mk-btn--lg">Start Trading</Link>
          <Link href="/how-it-works" className="mk-btn mk-btn--ghost mk-btn--lg">See how it works</Link>
        </motion.div>
      </div>
    </section>
  );
}
