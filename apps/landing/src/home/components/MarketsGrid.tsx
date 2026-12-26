'use client';

import { useRef } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { motion, useScroll, useTransform, useReducedMotion, type MotionValue } from 'framer-motion';
import { ArrowRight, ChevronRight, Copy, PieChart, Waypoints } from 'lucide-react';
import { INSTRUMENTS } from '../data';
import { PanelHead } from '../ui/PanelHead';

/**
 * "Everything a trading business runs on" — the reference's stacked
 * "trading modes" cards. Each capability is a full-width photo card that
 * pins under the header while the next one slides over it; the card
 * underneath recedes slightly, so the stack reads as physical layers.
 *
 * The backgrounds are teal-lit renders made for these cards (div_img1-3),
 * shown in full colour. The floating panels are drawn in code so they stay
 * crisp and on-brand at any size.
 */

const PHOTOS = [
  '/images/aetheris/div_img1.png',
  '/images/aetheris/div_img2.png',
  '/images/aetheris/div_img3.png',
];

function Toggle({ on = true }: { on?: boolean }) {
  return (
    <span aria-hidden className={`relative inline-flex h-[18px] w-8 flex-none items-center rounded-full ${on ? 'bg-[#0b8283]' : 'bg-white/15'}`}>
      <span className={`absolute size-3.5 rounded-full bg-white shadow-[0_1px_2px_rgba(0,0,0,0.4)] ${on ? 'left-[16px]' : 'left-0.5'}`} />
    </span>
  );
}

/** Liquidity routing: hybrid mode, decided per order. */
function RoutingPanel() {
  const rows = [
    { s: 'EURUSD', side: 'Buy', v: '1.00', b: 'A-book' },
    { s: 'XAUUSD', side: 'Sell', v: '0.50', b: 'B-book' },
    { s: 'BTCUSD', side: 'Buy', v: '0.10', b: 'A-book' },
  ];
  const cols = 'grid grid-cols-[1fr_40px_40px_60px] items-center gap-2';
  return (
    <div className="ae-ui ae-ui--float w-full">
      <PanelHead icon={Waypoints} title="Order routing" meta="Rules per client group">
        <span className="ae-ui-status">Live</span>
      </PanelHead>
      <div className="px-3.5 pt-3">
        <div className="grid grid-cols-3 rounded-[10px] border border-white/10 bg-black/30 p-0.5 text-center text-[11.5px]">
          <span className="py-1.5 text-white/45">A-book</span>
          <span className="rounded-lg bg-white/10 py-1.5 font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]">Hybrid</span>
          <span className="py-1.5 text-white/45">B-book</span>
        </div>
      </div>
      <div className="mt-2">
        <div className={`${cols} px-3.5 py-2`}>
          <span className="ae-ui-label">Symbol</span>
          <span className="ae-ui-label">Side</span>
          <span className="ae-ui-label text-right">Lots</span>
          <span className="ae-ui-label text-right">Route</span>
        </div>
        {rows.map((r) => (
          <div key={r.s} className={`${cols} border-t border-white/[0.06] px-3.5 py-2.5 text-[12.5px]`}>
            <span className="font-medium text-white">{r.s}</span>
            <span className={r.side === 'Buy' ? 'text-[var(--mk-up)]' : 'text-[var(--mk-down)]'}>{r.side}</span>
            <span className="ae-ui-num text-right text-white/60">{r.v}</span>
            <span className="text-right">
              <span className={`ae-ui-tag ${r.b === 'A-book' ? 'ae-ui-tag--accent' : ''}`}>{r.b}</span>
            </span>
          </div>
        ))}
      </div>
      <div className="border-t border-white/[0.06] p-3.5">
        <span className="ae-ui-btn ae-ui-btn--primary w-full">
          Route to LP <ArrowRight size={14} aria-hidden />
        </span>
      </div>
    </div>
  );
}

/** Managed accounts: allocation across investors, as one split bar. */
function AllocationPanel() {
  const rows = [
    { n: '80412337', p: 46, c: 'var(--mk-accent)' },
    { n: '80412902', p: 32, c: 'rgba(52, 178, 176, 0.5)' },
    { n: '80413118', p: 22, c: 'rgba(255, 255, 255, 0.28)' },
  ];
  return (
    <div className="ae-ui ae-ui--float w-full">
      <PanelHead icon={PieChart} title="PAMM allocation" meta={`Master account · ${rows.length} investors`}>
        <span className="ae-ui-chip">By equity</span>
      </PanelHead>
      <div className="px-3.5 pb-2 pt-4">
        <div className="flex h-2 gap-[3px] overflow-hidden rounded-full">
          {rows.map((r) => <span key={r.n} className="h-full first:rounded-l-full last:rounded-r-full" style={{ width: `${r.p}%`, background: r.c }} />)}
        </div>
      </div>
      {rows.map((r) => (
        <div key={r.n} className="ae-ui-row">
          <span className="flex min-w-0 items-center gap-2.5">
            <span className="ae-ui-dot" style={{ background: r.c }} />
            <span className="text-white/55">Investor</span>
            <span className="ae-ui-mono truncate text-white/85">{r.n}</span>
          </span>
          <span className="ae-ui-num font-medium text-white">{r.p}%</span>
        </div>
      ))}
      <div className="ae-ui-row border-t border-white/[0.07]">
        <span className="ae-ui-key">Performance fee</span>
        <span className="ae-ui-tag ae-ui-tag--accent">High-water mark</span>
      </div>
    </div>
  );
}

/** Copy trading: a master account and the followers mirroring it. */
function CopyPanel() {
  const followers = [
    { n: 'Follower A', i: 'FA', r: '1.0×' },
    { n: 'Follower B', i: 'FB', r: '0.5×' },
  ];
  return (
    <div className="ae-ui ae-ui--float w-full">
      <div className="ae-ui-head">
        <span className="ae-ui-headline">
          <span className="ae-ui-avatar size-8 rounded-lg text-[12px]" style={{ background: 'rgba(52,178,176,0.14)', borderColor: 'rgba(52,178,176,0.3)', color: '#7fdcd8' }}>M</span>
          <span className="min-w-0">
            <span className="ae-ui-title">Master account</span>
            <span className="ae-ui-meta">Hedging · USD</span>
          </span>
        </span>
        <Toggle />
      </div>
      <div className="flex items-center justify-between px-3.5 pb-1 pt-3">
        <span className="ae-ui-label">Followers</span>
        <span className="ae-ui-label">Ratio</span>
      </div>
      <div className="px-3.5 pb-2">
        {followers.map((f, idx) => (
          <div key={f.n} className="relative flex items-center justify-between py-2 pl-7">
            {/* tree connector from the master down to each follower */}
            {idx < followers.length - 1 && <span aria-hidden className="absolute bottom-0 left-[12px] top-0 border-l border-white/15" />}
            <span aria-hidden className="absolute left-[12px] top-0 h-1/2 w-[10px] rounded-bl-[6px] border-b border-l border-white/15" />
            <span className="flex items-center gap-2.5">
              <span className="ae-ui-avatar">{f.i}</span>
              <span className="text-[12.5px] text-white/85">{f.n}</span>
            </span>
            <span className="ae-ui-tag ae-ui-num">{f.r}</span>
          </div>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2 border-t border-white/[0.06] p-3.5">
        <span className="ae-ui-btn ae-ui-btn--primary">
          <Copy size={13} aria-hidden /> Copy
        </span>
        <span className="ae-ui-btn ae-ui-btn--ghost">Details</span>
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
      style={{ ['--stack-pt' as string]: `calc(var(--stack-top) + ${index} * var(--stack-step))` }}
    >
      <motion.div style={{ scale, transformOrigin: '50% 0%' }} className="w-full">
        <Link
          href={item.href}
          className="ae-card group relative block w-full md:h-[var(--stack-card)]"
        >
          {/* Photo */}
          <div className="mk-photo-tint absolute inset-0 hidden md:block">
            <Image
              src={PHOTOS[index] ?? PHOTOS[0]!}
              alt=""
              aria-hidden
              fill
              sizes="(max-width: 1180px) 100vw, 1180px"
              className="object-cover opacity-80 transition-transform duration-[1200ms] ease-out group-hover:scale-[1.04]"
            />
          </div>
          <div className="relative h-56 md:hidden">
            <div className="mk-photo-tint absolute inset-0">
              <Image src={PHOTOS[index] ?? PHOTOS[0]!} alt="" aria-hidden fill sizes="100vw" className="object-cover opacity-80" />
            </div>
          </div>
          <div aria-hidden className="pointer-events-none absolute inset-0 hidden md:block" style={{ background: 'linear-gradient(180deg, rgba(0,0,0,0.5) 0%, rgba(0,0,0,0) 26%), linear-gradient(90deg, rgba(0,0,0,0.6) 0%, rgba(0,0,0,0.15) 42%, rgba(0,0,0,0) 70%)' }} />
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
                initial={{ opacity: 0, y: 16 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.5 }}
                transition={{ duration: 0.8, ease: [0.22, 1, 0.36, 1], delay: 0.15 }}
                className="w-full max-w-[340px] md:w-[320px]"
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

        {/* Card geometry lives here so .ae-stack-trim can remove exactly the
            empty space the last card's 100svh track leaves under it. */}
        <div
          ref={stackRef}
          className="ae-stack-trim relative mt-10 flex flex-col gap-6 md:mt-0 md:block md:gap-0"
          style={{
            ['--stack-top' as string]: 'clamp(96px, 14svh, 140px)',
            ['--stack-step' as string]: '26px',
            ['--stack-card' as string]: 'min(560px, 70svh)',
            ['--stack-n' as string]: INSTRUMENTS.length,
          }}
        >
          {INSTRUMENTS.map((item, i) => (
            <StackCard key={item.title} item={item} index={i} total={INSTRUMENTS.length} progress={scrollYProgress} />
          ))}
        </div>
      </div>
    </section>
  );
}
