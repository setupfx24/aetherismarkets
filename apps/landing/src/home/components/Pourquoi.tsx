'use client';

import Image from 'next/image';
import Link from 'next/link';
import { motion } from 'framer-motion';
import {
  Activity, ArrowRight, BadgeCheck, CalendarRange, CreditCard, Droplets, Globe, KeyRound, Layers, LayoutDashboard, Lock,
  Monitor, Network, Palette, Plug, ScanFace, ShieldCheck, Smartphone, Timer, Users, Waypoints,
  type LucideIcon,
} from 'lucide-react';
import { REWARDS, SIGNUP_HREF, WHY_US } from '../data';
import { PanelHead } from '../ui/PanelHead';
import { BRAND_NAME } from '@/lib/brand';

/**
 * "Why brokers and prop firms build with us" — a bento of benefit cards.
 * Every claim is one of the six WHY_US entries plus the white-label offer
 * (REWARDS). Each benefit card carries a small piece of product UI drawn
 * in code (.ae-ui in styles.css) — real labels, values and states, so the
 * cards read as product rather than illustration. The "Built in-house"
 * statement card keeps its metallic ring by design.
 */

const why = (title: string) => WHY_US.find((w) => w.title === title) ?? WHY_US[0];

const EASE = [0.22, 1, 0.36, 1] as const;

const reveal = (i: number) => ({
  initial: { opacity: 0, y: 30 },
  whileInView: { opacity: 1, y: 0 },
  viewport: { once: true, amount: 0.25 },
  transition: { duration: 0.7, delay: 0.06 * i, ease: EASE },
});

/**
 * Background art for a bento card: background1.png at 15% behind the
 * Platforms, Risk and Integrations cards, backgrond2.png at 12% behind the
 * Delivery and Branding cards. It sits at -z-10 inside the card (.ae-card
 * isolates), so it paints over the card's own fill but under the text and
 * the panel.
 */
function CardBg({ src = '/images/aetheris/background1.png', opacity = 0.15 }: { src?: string; opacity?: number }) {
  return (
    <Image
      src={src}
      alt=""
      aria-hidden
      fill
      sizes="(min-width: 1180px) 560px, (min-width: 768px) 50vw, 100vw"
      className="pointer-events-none -z-10 object-cover"
      style={{ opacity }}
    />
  );
}

/** Client brand colour used in the white-label mock — deliberately not ours. */
const CLIENT_COLOUR = '#4c63d2';

function CardText({ icon: Icon, eyebrow, title, body }: { icon: LucideIcon; eyebrow: string; title: string; body: string }) {
  return (
    <div>
      <span className="ae-eyebrow">
        <Icon size={15} strokeWidth={2} aria-hidden />
        {eyebrow}
      </span>
      <h3 className="mt-4 text-[clamp(1.3rem,1.1rem+0.7vw,1.65rem)] font-medium leading-[1.15] tracking-[-0.025em] text-white">{title}</h3>
      <p className="mt-2.5 max-w-[42ch] text-[15px] leading-relaxed text-white/55">{body}</p>
    </div>
  );
}

/** Kickoff → build → live as a compact plan: one bar per phase. */
function LaunchPlan() {
  const rows = [
    { label: 'Kickoff', from: 0, to: 18, tone: 'rgba(255, 255, 255, 0.3)' },
    { label: 'Build & brand', from: 14, to: 80, tone: 'rgba(52, 178, 176, 0.55)' },
    { label: 'Go live', from: 78, to: 100, tone: 'var(--mk-accent)' },
  ];
  return (
    <div className="ae-ui mt-auto">
      <PanelHead icon={CalendarRange} title="Launch plan" meta="Weeks, not quarters">
        <span className="ae-ui-status">On track</span>
      </PanelHead>
      <div className="grid grid-cols-[92px_1fr] gap-x-4 px-4 pb-4 pt-3">
        <div>
          {rows.map((r) => (
            <div key={r.label} className="flex h-8 items-center text-[12px] text-white/65">{r.label}</div>
          ))}
        </div>
        <div className="relative">
          <div aria-hidden className="absolute inset-0 grid grid-cols-6 border-r border-white/[0.05]">
            {Array.from({ length: 6 }, (_, i) => <span key={i} className="border-l border-white/[0.05]" />)}
          </div>
          {rows.map((r, i) => (
            <div key={r.label} className="relative h-8">
              <motion.span
                aria-hidden
                className="absolute top-3 h-2 rounded-full"
                style={{ left: `${r.from}%`, width: `${r.to - r.from}%`, background: r.tone, transformOrigin: 'left center' }}
                initial={{ scaleX: 0 }}
                whileInView={{ scaleX: 1 }}
                viewport={{ once: true }}
                transition={{ delay: 0.15 + i * 0.25, duration: 0.9, ease: EASE }}
              />
            </div>
          ))}
        </div>
        <span />
        <div className="mt-2 flex justify-between">
          <span className="ae-ui-label">Start</span>
          <span className="ae-ui-label">Launch</span>
        </div>
      </div>
    </div>
  );
}

/** A client's site header, re-skinned: their domain, their mark, their colour. */
function BrandMock() {
  return (
    <div className="ae-ui mt-auto">
      <div className="flex items-center gap-3 border-b border-white/[0.07] px-4 py-2.5">
        <span className="flex gap-1.5" aria-hidden>
          {[0, 1, 2].map((i) => <span key={i} className="size-2 rounded-full bg-white/15" />)}
        </span>
        <span className="ae-ui-mono flex min-w-0 flex-1 items-center gap-1.5 rounded-md bg-white/[0.04] px-2.5 py-1 text-white/55">
          <Lock size={11} className="flex-none text-white/35" aria-hidden />
          <span className="truncate">trade.yourbrand.com</span>
        </span>
        <span className="ae-ui-status hidden sm:inline-flex">Published</span>
      </div>
      <div className="flex items-center justify-between gap-4 px-4 py-4">
        <span className="flex items-center gap-2.5">
          <span className="size-6 rounded-md" style={{ background: CLIENT_COLOUR, boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.25)' }} aria-hidden />
          <span className="text-[14px] font-semibold tracking-[-0.02em] text-white">YourBrand</span>
        </span>
        <span className="hidden gap-5 text-[12px] text-white/45 sm:flex">
          <span>Trade</span>
          <span>Accounts</span>
          <span>Support</span>
        </span>
        <span className="ae-ui-btn h-8 text-white" style={{ background: CLIENT_COLOUR, boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.2)' }}>Sign in</span>
      </div>
      <div className="ae-ui-grid grid-cols-2 border-t border-white/[0.07]">
        <div className="px-4 py-3">
          <div className="ae-ui-label">Primary colour</div>
          <div className="ae-ui-mono mt-1.5 flex items-center gap-2 text-white/75">
            <span className="size-3 rounded-[3px]" style={{ background: CLIENT_COLOUR }} aria-hidden />
            {CLIENT_COLOUR}
          </div>
        </div>
        <div className="px-4 py-3">
          <div className="ae-ui-label">Logo</div>
          <div className="ae-ui-mono mt-1.5 text-white/75">yourbrand.svg</div>
        </div>
      </div>
    </div>
  );
}

/** Web, mobile, desktop and the back office — one account model. */
function Surfaces() {
  const items = [
    { Icon: Globe, label: 'Web', meta: 'Traders' },
    { Icon: Smartphone, label: 'Mobile', meta: 'Traders' },
    { Icon: Monitor, label: 'Desktop', meta: 'Traders' },
    { Icon: LayoutDashboard, label: 'Back office', meta: 'Your team' },
  ];
  return (
    <div className="ae-ui mt-auto">
      <div className="ae-ui-grid grid-cols-2 sm:grid-cols-4">
        {items.map(({ Icon, label, meta }) => (
          <div key={label} className="flex flex-col gap-5 p-4">
            <span className="ae-ui-icon" aria-hidden><Icon size={14} strokeWidth={2} /></span>
            <span>
              <span className="block text-[13px] font-medium text-white">{label}</span>
              <span className="mt-0.5 block text-[11.5px] text-white/45">{meta}</span>
            </span>
          </div>
        ))}
      </div>
      <div className="flex items-center justify-between gap-3 border-t border-white/[0.07] px-4 py-3">
        <span className="flex min-w-0 items-center gap-2 text-[12px] text-white/60">
          <KeyRound size={13} className="flex-none text-white/45" aria-hidden />
          <span className="truncate">One login, one account</span>
        </span>
        <span className="ae-ui-status">Synced</span>
      </div>
    </div>
  );
}

/** Margin level against the stop-out and margin-call thresholds. */
function RiskPanel() {
  const level = 312;
  const max = 400;
  const marks = [
    { k: 'Margin call', v: 100 },
    { k: 'Stop-out', v: 50 },
  ];
  return (
    <div className="ae-ui mt-auto">
      <PanelHead icon={Activity} title="Risk engine" meta="SL / TP enforced server-side">
        <span className="ae-ui-status">Active</span>
      </PanelHead>
      <div className="px-4 pb-4 pt-4">
        <div className="flex items-end justify-between">
          <span className="ae-ui-key text-[12px]">Margin level</span>
          <span className="ae-ui-num text-[22px] font-medium leading-none tracking-[-0.02em] text-white">{level}%</span>
        </div>
        <div className="relative mt-3 h-1.5 rounded-full bg-white/[0.08]">
          <motion.span
            aria-hidden
            className="absolute inset-y-0 left-0 rounded-full bg-[var(--mk-accent)]"
            style={{ width: `${(level / max) * 100}%`, transformOrigin: 'left center' }}
            initial={{ scaleX: 0 }}
            whileInView={{ scaleX: 1 }}
            viewport={{ once: true }}
            transition={{ duration: 1.2, ease: EASE, delay: 0.2 }}
          />
          {marks.map((m) => (
            <span key={m.k} aria-hidden className="absolute -top-1 h-3.5 w-px bg-white/70" style={{ left: `${(m.v / max) * 100}%` }} />
          ))}
        </div>
      </div>
      {marks.map((m) => (
        <div key={m.k} className="ae-ui-row border-t border-white/[0.06]">
          <span className="ae-ui-key flex items-center gap-2.5">
            <span aria-hidden className="h-3 w-px bg-white/70" />
            {m.k}
          </span>
          <span className="ae-ui-num text-white">{m.v}%</span>
        </div>
      ))}
    </div>
  );
}

/** What the platform connects to, each with a live state. */
function IntegrationGrid() {
  const items = [
    { Icon: CreditCard, label: 'Payments' },
    { Icon: ScanFace, label: 'KYC / AML' },
    { Icon: Droplets, label: 'Liquidity' },
    { Icon: Waypoints, label: 'Bridges' },
    { Icon: Users, label: 'CRM' },
    { Icon: Plug, label: 'APIs' },
  ];
  return (
    <div className="ae-ui mt-auto">
      <PanelHead icon={Network} title="Connected services" meta="Your providers, not ours">
        <span className="ae-ui-chip">{items.length} connected</span>
      </PanelHead>
      <div className="ae-ui-grid grid-cols-2 sm:grid-cols-3">
        {items.map(({ Icon, label }) => (
          <div key={label} className="flex items-center justify-between gap-2 px-4 py-3.5">
            <span className="flex min-w-0 items-center gap-2.5">
              <Icon size={15} strokeWidth={1.75} className="flex-none text-white/55" aria-hidden />
              <span className="truncate text-[12.5px] text-white/85">{label}</span>
            </span>
            <span className="ae-ui-dot" aria-hidden />
          </div>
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

  const card = 'ae-card ae-lift flex flex-col gap-10 p-7 md:p-9';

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
          <motion.div {...reveal(0)} className={card}>
            <CardBg src="/images/aetheris/backgrond2.png" opacity={0.12} />
            <CardText icon={Timer} eyebrow="Delivery" title={fast.title} body={fast.body} />
            <LaunchPlan />
          </motion.div>

          <motion.div {...reveal(1)} className={card}>
            <CardBg src="/images/aetheris/backgrond2.png" opacity={0.12} />
            <CardText icon={Palette} eyebrow="Branding" title={brand.title} body={brand.body} />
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

          {/* The last four cards share one 2x2 block whose rows are equal
              (auto-rows-fr), so all four are the same size from md up. */}
          <div className="grid grid-cols-1 gap-4 md:col-span-2 md:grid-cols-2 md:auto-rows-fr">
            <motion.div {...reveal(0)} className={card}>
              <CardBg />
              <CardText icon={Layers} eyebrow="Platforms" title={surfaces.title} body={surfaces.body} />
              <Surfaces />
            </motion.div>

            <motion.div {...reveal(1)} className={card}>
              <CardBg />
              <CardText icon={ShieldCheck} eyebrow="Risk management" title={risk.title} body={risk.body} />
              <RiskPanel />
            </motion.div>

            <motion.div {...reveal(0)} className={card}>
              <CardBg />
              <CardText icon={Plug} eyebrow="Integrations" title={integrations.title} body={integrations.body} />
              <IntegrationGrid />
            </motion.div>

            {offer && (
              <motion.div {...reveal(1)} className="h-full">
                <Link href={offer.href} className="ae-card ae-card--green group flex h-full min-h-[340px] flex-col justify-between p-7 md:p-9">
                  <span className="ae-eyebrow text-white/80">
                    <BadgeCheck size={15} strokeWidth={2} style={{ color: '#fff' }} aria-hidden />
                    White label
                  </span>
                  <div>
                    <h3 className="text-[clamp(1.8rem,1.4rem+1.4vw,2.4rem)] font-medium leading-[1.06] tracking-[-0.035em] text-white">{offer.title}</h3>
                    <p className="mt-3 max-w-[40ch] text-[16px] leading-relaxed text-white/75">{offer.body}</p>
                    <span className="mt-6 inline-flex h-10 items-center gap-2 rounded-lg bg-white px-4 text-[14px] font-medium text-[#054f50] transition-[gap] group-hover:gap-3">
                      Learn more <ArrowRight size={16} aria-hidden />
                    </span>
                  </div>
                </Link>
              </motion.div>
            )}
          </div>
        </div>

        <motion.div {...reveal(0)} className="mt-10 flex flex-wrap items-center justify-center gap-3">
          <Link href={SIGNUP_HREF} className="mk-btn mk-btn--primary mk-btn--lg">Start Trading</Link>
          <Link href="/how-it-works" className="mk-btn mk-btn--ghost mk-btn--lg">See how it works</Link>
        </motion.div>
      </div>
    </section>
  );
}
