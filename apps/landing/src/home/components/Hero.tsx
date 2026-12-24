'use client';

import { useRef, type PointerEvent } from 'react';
import {
  motion,
  useMotionTemplate,
  useMotionValue,
  useReducedMotion,
  useScroll,
  useSpring,
  useTransform,
} from 'framer-motion';
import Image from 'next/image';
import Link from 'next/link';
import { ChevronRight, Cpu, Headphones, Zap } from 'lucide-react';
import { LiveTickerBar } from './LiveTickerBar';
import { HERO, HERO_TRUST_PILLS, SIGNUP_HREF } from '../data';
import { BRAND_NAME } from '@/lib/brand';

const rise = (delay: number) => ({
  initial: { opacity: 0, y: 18, filter: 'blur(6px)' },
  animate: { opacity: 1, y: 0, filter: 'blur(0px)' },
  transition: { delay, duration: 0.8, ease: [0.22, 1, 0.36, 1] as const },
});

/** Icons for the three trust points, in the order HERO_TRUST_PILLS lists them. */
const TRUST_ICONS = [Cpu, Zap, Headphones];
const TRUST_GEMS = ['', 'ae-gem--mint', 'ae-gem--graphite'];

/** Stacked slabs behind the screen, 2.5px apart: a solid ~35px device body. */
const DEPTH_LAYERS = 14;
const LAYER_GAP = 2.5;
const LAYER_BG = Array.from({ length: DEPTH_LAYERS }, (_, i) => {
  const l = 25 - i * 1.1; // lit at the front edge, darker toward the back
  return `linear-gradient(180deg, hsl(178 9% ${l}%) 0%, hsl(180 7% ${Math.max(l - 12, 4)}%) 100%)`;
});

/** Splits the headline so its closing phrase can carry the accent. */
function splitHeadline(text: string): [string, string] {
  const marker = ' for ';
  const i = text.indexOf(marker);
  return i === -1 ? [text, ''] : [text.slice(0, i + marker.length), text.slice(i + marker.length)];
}

export function Hero() {
  const stageRef = useRef<HTMLDivElement>(null);
  const reduce = useReducedMotion();
  // The product shot starts tipped far back in space and eases up as it
  // scrolls into view, but keeps a resting tilt so it always reads as a
  // physical screen rather than a flat picture.
  const { scrollYProgress } = useScroll({ target: stageRef, offset: ['start end', 'start 0.18'] });
  const scrollTilt = useTransform(scrollYProgress, [0, 1], reduce ? [10, 10] : [34, 10]);
  const scale = useTransform(scrollYProgress, [0, 1], reduce ? [1, 1] : [0.86, 1]);
  const y = useTransform(scrollYProgress, [0, 1], reduce ? [0, 0] : [40, 0]);
  const glow = useTransform(scrollYProgress, [0, 1], [0.25, 0.75]);

  // Mouse tilt: the device turns toward the pointer, and a soft glare
  // slides across the glass with it.
  const px = useMotionValue(0);
  const py = useMotionValue(0);
  const spring = { stiffness: 110, damping: 18, mass: 0.6 };
  const sx = useSpring(px, spring);
  const sy = useSpring(py, spring);
  const rotateY = useTransform(sx, [-0.5, 0.5], [-12, 12]);
  const tiltX = useTransform(sy, [-0.5, 0.5], [6, -6]);
  const rotateX = useTransform([scrollTilt, tiltX], ([a, b]) => (a as number) + (b as number));
  const glareX = useTransform(sx, [-0.5, 0.5], ['15%', '85%']);
  const glareY = useTransform(sy, [-0.5, 0.5], ['5%', '60%']);
  const glare = useMotionTemplate`radial-gradient(55% 45% at ${glareX} ${glareY}, rgba(255,255,255,0.09), rgba(255,255,255,0) 70%)`;

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (reduce || e.pointerType !== 'mouse') return;
    const r = e.currentTarget.getBoundingClientRect();
    px.set((e.clientX - r.left) / r.width - 0.5);
    py.set((e.clientY - r.top) / r.height - 0.5);
  };
  const onPointerLeave = () => {
    px.set(0);
    py.set(0);
  };

  const [lead, accent] = splitHeadline(HERO.headline);

  return (
    // The hero stays pure black on the grey home canvas; its own fades
    // (product shot) resolve to black through --ae-page.
    <section className="relative overflow-hidden" style={{ background: '#000', ['--ae-page' as string]: '#000' }}>
      {/* Background art: top of the hero at its own height, faded out below. */}
      <div aria-hidden className="ae-hero-bg">
        <Image src="/images/aetheris/hero_img1.png" alt="" fill priority quality={85} sizes="100vw" className="object-cover object-top" />
      </div>

      <div
        className="mk-container relative z-10 flex flex-col items-center text-center"
        style={{
          paddingTop: 'clamp(7rem, 5rem + 4vw, 8.5rem)',
          gap: 'var(--mk-space-5)',
        }}
      >
        <motion.span {...rise(0.05)} className="mk-kicker">
          {HERO.pill}
          <span className="rounded-full bg-white/10 px-2 py-0.5 text-[11px] text-white/70">{HERO.pillBadge}</span>
        </motion.span>

        {/* Two lines from sm up: "Trading platforms built for" / "brokers and prop firms".
            On phones the break is dropped and the headline wraps naturally. */}
        <motion.h1 {...rise(0.12)} className="mk-display">
          {lead}
          {accent && (
            <>
              <br className="hidden sm:inline" />
              <span className="mk-accent-text">{accent}</span>
            </>
          )}
        </motion.h1>

        <motion.p {...rise(0.2)} className="mk-lead" style={{ maxWidth: '54ch' }}>
          {HERO.sub}
        </motion.p>

        <motion.div {...rise(0.28)} className="flex flex-col items-center" style={{ gap: 'var(--mk-space-4)', paddingTop: 'var(--mk-space-2)' }}>
          <Link href={SIGNUP_HREF} className="mk-btn mk-btn--primary mk-btn--lg">
            {HERO.ctaPrimary}
          </Link>
          <Link href={HERO.ctaSecondaryHref} className="mk-link" style={{ fontSize: 'var(--mk-text-body)' }}>
            {HERO.ctaSecondary}
            <ChevronRight size={17} />
          </Link>
        </motion.div>
      </div>

      {/* Product shot as a 3D device — pulled up so its top edge already shows
          in the first screen. The fade wrapper carries the perspective, so its
          opacity never flattens the 3D body inside it. */}
      <div
        ref={stageRef}
        onPointerMove={onPointerMove}
        onPointerLeave={onPointerLeave}
        className="ae-stage relative mx-auto w-full"
        style={{ maxWidth: '1240px', paddingInline: 'var(--mk-gutter)', marginTop: 'clamp(2rem, 1rem + 2vw, 3rem)' }}
      >
        <motion.div aria-hidden className="ae-spot" style={{ top: '-12%', width: '70%', height: '70%', opacity: glow }} />
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 0.4, duration: 1, ease: [0.22, 1, 0.36, 1] }}
          className="ae-stage-view"
        >
          <motion.div style={{ rotateX, rotateY, scale, y, transformOrigin: '50% 0%' }} className="ae-device">
            <div className="ae-sway">
              {LAYER_BG.map((background, i) => (
                <span
                  key={i}
                  aria-hidden
                  className={`ae-device-layer${i === DEPTH_LAYERS - 1 ? ' ae-device-layer--back' : ''}`}
                  style={{ background, transform: `translateZ(${-(i + 1) * LAYER_GAP}px)` }}
                />
              ))}
              <div className="ae-screen">
                <div className="ae-screen-inner">
                  <Image
                    src="/images/aetheris/terminal-desktop.webp"
                    alt={`The ${BRAND_NAME} trading terminal: live chart, instrument list, open positions and account summary`}
                    width={2400}
                    height={1440}
                    priority
                    sizes="(max-width: 1240px) 100vw, 1200px"
                    className="h-auto w-full"
                  />
                  <motion.div aria-hidden className="pointer-events-none absolute inset-0" style={{ background: glare }} />
                </div>
              </div>
            </div>
          </motion.div>
        </motion.div>
        {/* fade the bottom of the shot into the page */}
        <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-1/3" style={{ background: 'linear-gradient(180deg, transparent 0%, var(--ae-page, #000) 92%)' }} />
      </div>

      {/* What we are, in three lines. */}
      <div className="mk-container relative z-10" style={{ marginTop: 'calc(-1 * clamp(2.5rem, 1rem + 6vw, 7rem))', paddingBottom: 'var(--mk-space-8)' }}>
        <motion.ul
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.4 }}
          transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
          className="grid w-full grid-cols-1 gap-3 text-left sm:grid-cols-3"
        >
          {HERO_TRUST_PILLS.map(({ label, sub }, i) => {
            const Icon = TRUST_ICONS[i] ?? Cpu;
            return (
              <li key={label} className="ae-card flex items-center gap-4 p-5">
                <span className={`ae-gem ${TRUST_GEMS[i] ?? ''}`} style={{ ['--gem-size' as string]: '52px' }} aria-hidden>
                  <Icon size={22} strokeWidth={2.2} />
                </span>
                <span className="min-w-0">
                  <span className="block text-[17px] font-medium tracking-[-0.01em] text-white">{label}</span>
                  <span className="mt-0.5 block text-[14px] leading-snug text-white/55">{sub}</span>
                </span>
              </li>
            );
          })}
        </motion.ul>
      </div>

      <p className="sr-only">
        {BRAND_NAME} — a software development company building white-label
        trading platforms, back offices and risk engines for brokers and prop firms.
      </p>

      <LiveTickerBar />
    </section>
  );
}
