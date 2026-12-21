'use client';

import { useRef } from 'react';
import Link from 'next/link';
import { motion, useScroll, useTransform, useReducedMotion, type MotionValue } from 'framer-motion';
import { ChevronRight, MessageSquareText, Palette, Rocket } from 'lucide-react';
import { HOW_IT_WORKS, SIGNUP_HREF } from '../data';
import { BRAND_NAME } from '@/lib/brand';

/**
 * "Join" — the three delivery steps as the reference's stacked
 * "knowledge base" cards: copy on the left, a lit 3D object on the right,
 * each card pinning while the next slides over it.
 *
 * Steps come from HOW_IT_WORKS so the homepage and /how-it-works cannot
 * drift apart.
 */

/** Step 1 — the first call: stacked speech bubbles. */
function CallVisual() {
  return (
    <div className="relative h-full w-full">
      <div className="absolute left-[10%] top-[18%] w-[62%] rounded-[22px] rounded-bl-md p-4 ae-glass ae-float">
        <div className="h-2.5 w-3/4 rounded-full bg-white/30" />
        <div className="mt-2 h-2 w-1/2 rounded-full bg-white/15" />
      </div>
      <div className="absolute bottom-[18%] right-[8%] w-[58%] rounded-[22px] rounded-br-md p-4 text-black ae-float-slow" style={{ background: 'var(--mk-grad)', boxShadow: '0 20px 50px -10px rgba(46,255,110,0.5)' }}>
        <div className="h-2.5 w-2/3 rounded-full bg-black/35" />
        <div className="mt-2 h-2 w-1/3 rounded-full bg-black/20" />
      </div>
      <span className="ae-gem absolute bottom-[8%] left-[14%]" style={{ ['--gem-size' as string]: '86px' }}>
        <MessageSquareText size={38} strokeWidth={2} />
      </span>
    </div>
  );
}

/** Step 2 — build and brand: palette gem over colour chips. */
function BrandVisual() {
  const chips = ['#5ef03c', '#4f8bff', '#b48cff', '#ffcf4d'];
  return (
    <div className="relative h-full w-full">
      <div className="absolute inset-x-[12%] top-[20%] grid grid-cols-4 gap-3" style={{ transform: 'perspective(700px) rotateX(38deg) rotateZ(-6deg)' }}>
        {chips.map((c) => (
          <span key={c} className="aspect-square rounded-2xl" style={{ background: `linear-gradient(160deg, ${c}, rgba(0,0,0,0.6))`, boxShadow: `0 18px 30px -12px ${c}` }} />
        ))}
      </div>
      <span className="ae-gem ae-gem--violet ae-float absolute bottom-[10%] left-1/2 -ml-[52px]" style={{ ['--gem-size' as string]: '104px' }}>
        <Palette size={46} strokeWidth={2} />
      </span>
    </div>
  );
}

/** Step 3 — go live: an uptime ring, as the reference's analytics ring. */
function LiveVisual() {
  return (
    <div className="relative grid h-full w-full place-items-center">
      <svg viewBox="0 0 200 200" className="w-[min(240px,70%)]" aria-hidden>
        <defs>
          <linearGradient id="ae-live" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#00ffb2" />
            <stop offset="1" stopColor="#3dff00" />
          </linearGradient>
        </defs>
        <circle cx="100" cy="100" r="78" fill="none" stroke="rgba(255,255,255,0.07)" strokeWidth="22" />
        <motion.circle
          cx="100" cy="100" r="78" fill="none" stroke="url(#ae-live)" strokeWidth="22" strokeLinecap="round"
          strokeDasharray={2 * Math.PI * 78}
          initial={{ strokeDashoffset: 2 * Math.PI * 78 }}
          whileInView={{ strokeDashoffset: 2 * Math.PI * 78 * 0.06 }}
          viewport={{ once: true }}
          transition={{ duration: 1.8, ease: [0.22, 1, 0.36, 1] }}
          transform="rotate(-90 100 100)"
          style={{ filter: 'drop-shadow(0 0 10px rgba(46,255,110,0.6))' }}
        />
        <circle cx="100" cy="100" r="50" fill="none" stroke="rgba(150,110,255,0.6)" strokeWidth="10" strokeDasharray="220 400" transform="rotate(120 100 100)" />
      </svg>
      <span className="ae-gem ae-gem--mint absolute" style={{ ['--gem-size' as string]: '70px' }}>
        <Rocket size={32} strokeWidth={2} />
      </span>
    </div>
  );
}

const VISUALS = [CallVisual, BrandVisual, LiveVisual];

function StepCard({ step, index, total, progress }: {
  step: (typeof HOW_IT_WORKS)[number];
  index: number;
  total: number;
  progress: MotionValue<number>;
}) {
  const reduce = useReducedMotion();
  const target = 1 - (total - index - 1) * 0.04;
  const scale = useTransform(progress, [index / total, 1], [1, reduce ? 1 : target]);
  const Visual = VISUALS[index] ?? CallVisual;

  return (
    <div
      className="md:sticky md:top-0 md:flex md:h-[100svh] md:items-start md:justify-center md:pt-[var(--stack-pt)]"
      style={{ ['--stack-pt' as string]: `calc(clamp(96px, 16svh, 150px) + ${index * 24}px)` }}
    >
      <motion.div style={{ scale, transformOrigin: '50% 0%' }} className="w-full">
        <div className="ae-card ae-card--lamp grid grid-cols-1 overflow-hidden md:h-[min(440px,62svh)] md:grid-cols-[1.05fr_1fr]">
          <div className="flex flex-col justify-between gap-8 p-7 md:p-10">
            <div className="flex items-center gap-3">
              <span className="grid size-10 place-items-center rounded-full text-[15px] font-semibold text-black" style={{ background: 'var(--mk-grad)', boxShadow: '0 0 20px rgba(46,255,110,0.5)' }}>
                {step.n}
              </span>
              <span className="text-[13px] text-white/45">Step {step.n} of {total}</span>
            </div>
            <div>
              <h3 className="text-[clamp(1.7rem,1.2rem+1.6vw,2.5rem)] font-medium leading-[1.06] tracking-[-0.035em] text-white">{step.title}</h3>
              <p className="mt-3 max-w-[42ch] text-[16px] leading-relaxed text-white/60">{step.body}</p>
            </div>
          </div>
          <div className="relative h-[260px] md:h-auto">
            <Visual />
          </div>
        </div>
      </motion.div>
    </div>
  );
}

export function JoinPanel() {
  const stackRef = useRef<HTMLDivElement>(null);
  const { scrollYProgress } = useScroll({ target: stackRef, offset: ['start start', 'end end'] });

  return (
    <section className="mk-section relative" style={{ paddingBottom: 'calc(var(--mk-section-y) * 0.6)' }}>
      <div className="mk-container">
        <motion.div
          initial={{ opacity: 0, y: 24 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.5 }}
          transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
          className="mx-auto flex max-w-3xl flex-col items-center gap-4 text-center"
        >
          <h2 className="ae-title">Join <span className="mk-accent-text">{BRAND_NAME}</span></h2>
          <p className="ae-sub">From first call to live platform.</p>
        </motion.div>

        <div ref={stackRef} className="relative mt-10 flex flex-col gap-4 md:mt-0 md:block">
          {HOW_IT_WORKS.map((step, i) => (
            <StepCard key={step.n} step={step} index={i} total={HOW_IT_WORKS.length} progress={scrollYProgress} />
          ))}
        </div>

        <div className="mt-10 flex justify-center">
          <Link href={SIGNUP_HREF} className="mk-btn mk-btn--primary mk-btn--lg">
            Book a Demo <ChevronRight size={17} />
          </Link>
        </div>
      </div>
    </section>
  );
}
