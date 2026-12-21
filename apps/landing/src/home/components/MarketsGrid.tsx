'use client';

import { useRef } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { motion, useScroll, useTransform, useReducedMotion, type MotionValue } from 'framer-motion';
import { ChevronRight } from 'lucide-react';
import { INSTRUMENTS } from '../data';

/**
 * "Everything a trading business runs on" — the reference's stacked
 * "trading modes" cards. Each capability is a full-width photo card that
 * pins under the header while the next one slides over it; the card
 * underneath recedes slightly, so the stack reads as physical layers.
 *
 * The photography is the interim set from assets/photos, toned into the
 * dark palette (.mk-photo-tone). The floating panels are drawn in code so
 * they stay crisp and on-brand at any size.
 */

const PHOTOS = [
  '/images/aetheris/photo-stock-market.webp',
  '/images/aetheris/photo-dashboard.webp',
  '/images/aetheris/photo-trading-screen.webp',
];

function Toggle({ on = true }: { on?: boolean }) {
  return (
    <span className={`relative inline-flex h-5 w-9 items-center rounded-full ${on ? 'bg-[#3dff00]' : 'bg-white/15'}`}>
      <span className={`absolute size-4 rounded-full bg-white shadow ${on ? 'left-[18px]' : 'left-0.5'}`} />
    </span>
  );
}

/** Liquidity routing: per-order A-book / B-book decision. */
function RoutingPanel() {
  const rows = [
    { s: 'EURUSD', v: '1.00', b: 'A-book' },
    { s: 'XAUUSD', v: '0.50', b: 'B-book' },
    { s: 'BTCUSD', v: '0.10', b: 'A-book' },
  ];
  return (
    <div className="ae-glass w-full max-w-[290px] p-3.5">
      <div className="flex items-center justify-between px-1 pb-3 pt-1">
        <span className="text-[13px] font-medium text-white">Order routing</span>
        <Toggle />
      </div>
      <div className="mb-2 grid grid-cols-2 gap-1 rounded-xl bg-black/40 p-1 text-center text-[12px] font-medium">
        <span className="rounded-lg bg-white/15 py-1.5 text-white">A-book</span>
        <span className="py-1.5 text-white/55">B-book</span>
      </div>
      <div className="flex flex-col gap-1.5">
        {rows.map((r) => (
          <div key={r.s} className="ae-glass-row flex items-center justify-between px-3 py-2.5 text-[12px]">
            <span className="font-medium text-white">{r.s}</span>
            <span className="text-white/50">{r.v} lot</span>
            <span className={r.b === 'A-book' ? 'text-[#5ef03c]' : 'text-white/70'}>{r.b}</span>
          </div>
        ))}
      </div>
      <div className="mt-2.5 rounded-xl py-2.5 text-center text-[13px] font-semibold text-black" style={{ background: 'var(--mk-grad)' }}>
        Route to LP
      </div>
    </div>
  );
}

/** Managed accounts: allocation across investors. */
function AllocationPanel() {
  const rows = [
    { n: 'Investor 80412337', p: 46 },
    { n: 'Investor 80412902', p: 32 },
    { n: 'Investor 80413118', p: 22 },
  ];
  return (
    <div className="ae-glass w-full max-w-[290px] p-3.5">
      <div className="flex items-center justify-between px-1 pb-3 pt-1">
        <span className="text-[13px] font-medium text-white">PAMM allocation</span>
        <span className="rounded-md bg-white/10 px-2 py-0.5 text-[11px] text-white/70">Equity</span>
      </div>
      <div className="flex flex-col gap-1.5">
        {rows.map((r) => (
          <div key={r.n} className="ae-glass-row px-3 py-2.5">
            <div className="flex items-center justify-between text-[12px]">
              <span className="font-mono text-white/85">{r.n}</span>
              <span className="font-medium text-white">{r.p}%</span>
            </div>
            <div className="ae-progress mt-2" style={{ height: 5 }}>
              <span style={{ width: `${r.p * 2}%` }} />
            </div>
          </div>
        ))}
      </div>
      <div className="ae-glass-row mt-1.5 flex items-center justify-between px-3 py-2.5 text-[12px]">
        <span className="text-white/55">Performance fee</span>
        <span className="font-medium text-white">High-water mark</span>
      </div>
    </div>
  );
}

/** Copy trading: master → followers. */
function CopyPanel() {
  return (
    <div className="ae-glass w-full max-w-[290px] p-3.5">
      <div className="ae-glass-row flex items-center gap-3 px-3 py-3">
        <span className="grid size-9 place-items-center rounded-xl text-[13px] font-bold text-black" style={{ background: 'var(--mk-grad)' }}>M</span>
        <span className="min-w-0 flex-1">
          <span className="block text-[13px] font-medium text-white">Master account</span>
          <span className="block text-[11px] text-white/50">Hedging · USD</span>
        </span>
        <Toggle />
      </div>
      <div className="mx-auto my-1.5 h-4 w-px bg-gradient-to-b from-white/30 to-transparent" />
      <div className="flex flex-col gap-1.5">
        {['Follower A', 'Follower B'].map((f, i) => (
          <div key={f} className="ae-glass-row flex items-center justify-between px-3 py-2.5 text-[12px]">
            <span className="text-white/85">{f}</span>
            <span className="text-white/50">Ratio {i === 0 ? '1.0×' : '0.5×'}</span>
          </div>
        ))}
      </div>
      <div className="mt-2.5 grid grid-cols-2 gap-1.5 text-center text-[13px] font-semibold">
        <span className="rounded-xl py-2.5 text-black" style={{ background: 'var(--mk-grad)' }}>Copy</span>
        <span className="rounded-xl bg-white/10 py-2.5 text-white">Details</span>
      </div>
    </div>
  );
}

const PANELS = [RoutingPanel, AllocationPanel, CopyPanel];

function StackCard({
  item, index, total, progress,
}: {
  item: (typeof INSTRUMENTS)[number];
  index: number;
  total: number;
  progress: MotionValue<number>;
}) {
  const reduce = useReducedMotion();
  const target = 1 - (total - index - 1) * 0.045;
  const scale = useTransform(progress, [index / total, 1], [1, reduce ? 1 : target]);
  const dim = useTransform(progress, [index / total, 1], [0, reduce ? 0 : (total - index - 1) * 0.18]);
  const Panel = PANELS[index] ?? RoutingPanel;

  return (
    <div
      className="md:sticky md:top-0 md:flex md:h-[100svh] md:items-start md:justify-center md:pt-[var(--stack-pt)]"
      style={{ ['--stack-pt' as string]: `calc(clamp(96px, 14svh, 140px) + ${index * 26}px)` }}
    >
      <motion.div style={{ scale, transformOrigin: '50% 0%' }} className="w-full">
        <Link
          href={item.href}
          className="ae-card group relative block w-full md:h-[min(560px,70svh)]"
        >
          {/* Photo */}
          <div className="mk-photo-tint absolute inset-0 hidden md:block">
            <Image
              src={PHOTOS[index] ?? PHOTOS[0]!}
              alt=""
              aria-hidden
              fill
              sizes="(max-width: 1180px) 100vw, 1180px"
              className="mk-photo-tone object-cover transition-transform duration-[1200ms] ease-out group-hover:scale-[1.04]"
            />
          </div>
          <div className="relative h-56 md:hidden">
            <div className="mk-photo-tint absolute inset-0">
              <Image src={PHOTOS[index] ?? PHOTOS[0]!} alt="" aria-hidden fill sizes="100vw" className="mk-photo-tone object-cover" />
            </div>
          </div>
          <div aria-hidden className="pointer-events-none absolute inset-0 hidden md:block" style={{ background: 'linear-gradient(180deg, rgba(0,0,0,0.7) 0%, rgba(0,0,0,0) 30%), linear-gradient(90deg, rgba(0,0,0,0.85) 0%, rgba(0,0,0,0.35) 45%, rgba(0,0,0,0.25) 100%)' }} />
          <motion.div aria-hidden className="pointer-events-none absolute inset-0 bg-black" style={{ opacity: dim }} />

          <div className="relative grid h-full grid-cols-1 gap-6 p-6 md:grid-cols-[1fr_auto] md:p-10">
            <div className="flex flex-col justify-between gap-6">
              <div>
                <span className="mk-badge" style={{ background: 'rgba(0,0,0,0.45)', color: 'rgba(255,255,255,0.8)', backdropFilter: 'blur(8px)' }}>
                  {item.badge}
                </span>
                <h3 className="mt-4 text-[clamp(1.9rem,1.3rem+2vw,3rem)] font-medium leading-[1.02] tracking-[-0.035em] text-white">
                  {item.title}
                </h3>
              </div>
              <div className="max-w-[34ch]">
                <p className="text-[16px] leading-relaxed text-white/75">{item.body}</p>
                <span className="mk-link mt-3">
                  Learn more <ChevronRight size={16} />
                </span>
              </div>
            </div>
            <div className="flex items-center justify-center md:justify-end">
              <motion.div
                initial={{ opacity: 0, y: 30, rotate: 2 }}
                whileInView={{ opacity: 1, y: 0, rotate: 0 }}
                viewport={{ once: true, amount: 0.5 }}
                transition={{ duration: 0.8, ease: [0.22, 1, 0.36, 1], delay: 0.15 }}
                className="w-full md:w-[290px]"
              >
                <Panel />
              </motion.div>
            </div>
          </div>
        </Link>
      </motion.div>
    </div>
  );
}

export function MarketsGrid() {
  const stackRef = useRef<HTMLDivElement>(null);
  const { scrollYProgress } = useScroll({ target: stackRef, offset: ['start start', 'end end'] });

  return (
    <section id="markets" className="mk-section relative" style={{ paddingBottom: 'calc(var(--mk-section-y) * 0.5)' }}>
      <div className="mk-container">
        <motion.div
          initial={{ opacity: 0, y: 24 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.5 }}
          transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
          className="mx-auto flex max-w-3xl flex-col items-center gap-5 text-center"
        >
          <span className="mk-kicker">What ships with it</span>
          <h2 className="ae-title">
            Everything a trading business <span className="mk-accent-text">runs on</span>
          </h2>
          <p className="ae-sub max-w-[56ch]">
            Liquidity routing, managed accounts and copy trading — all administered from one back office, all shipped white-label under your brand.
          </p>
          <Link href="/platforms/web" className="mk-link">
            Explore platforms <ChevronRight size={16} />
          </Link>
        </motion.div>

        <div ref={stackRef} className="relative mt-10 flex flex-col gap-6 md:mt-0 md:block md:gap-0">
          {INSTRUMENTS.map((item, i) => (
            <StackCard key={item.title} item={item} index={i} total={INSTRUMENTS.length} progress={scrollYProgress} />
          ))}
        </div>
      </div>
    </section>
  );
}
