'use client';

import { useRef } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { motion, useScroll, useTransform, useReducedMotion, type MotionValue } from 'framer-motion';
import { Check, ChevronRight, FileText, Rocket, SlidersHorizontal } from 'lucide-react';
import { HOW_IT_WORKS, SIGNUP_HREF } from '../data';
import { PanelHead } from '../ui/PanelHead';
import { BRAND_NAME } from '@/lib/brand';

/**
 * "Join" — the three delivery steps as stacked cards: copy on the left,
 * the document that step produces on the right (brief → configuration →
 * release), each card pinning while the next slides over it. The panels
 * are .ae-ui surfaces with real fields and states, set on a faint dot grid.
 *
 * Steps come from HOW_IT_WORKS so the homepage and /how-it-works cannot
 * drift apart.
 */

const STEP_LABELS = ['Discovery', 'Build', 'Launch'];

/** Background art for the copy side of each step card, in step order. */
const STEP_IMAGES = [
  '/images/aetheris/card_img1.png',
  '/images/aetheris/card_img2.png',
  '/images/aetheris/card_img3.png',
];

/** Darkens the top (step label) and bottom (title and copy) over the art. */
const STEP_SHADE =
  'linear-gradient(180deg, rgba(0,0,0,0.6) 0%, rgba(0,0,0,0) 26%, rgba(0,0,0,0) 42%, rgba(0,0,0,0.6) 68%, rgba(0,0,0,0.9) 100%)';

/** Client brand colour in the configuration mock — deliberately not ours. */
const CLIENT_COLOUR = '#4c63d2';

/** Step 1 — the brief that comes out of the first call. */
function BriefPanel() {
  const rows = [
    { k: 'Markets', v: 'FX, metals, indices' },
    { k: 'Instruments', v: 'CFDs, crypto' },
    { k: 'Order flow', v: 'A-book / B-book' },
    { k: 'Integrations', v: 'PSP, KYC, CRM' },
  ];
  return (
    <div className="ae-ui w-full">
      <PanelHead icon={FileText} title="Project brief" meta="From your discovery call">
        <span className="ae-ui-status ae-ui-status--muted">Draft</span>
      </PanelHead>
      {rows.map((r) => (
        <div key={r.k} className="ae-ui-row">
          <span className="ae-ui-key">{r.k}</span>
          <span className="text-right text-white/85">{r.v}</span>
        </div>
      ))}
    </div>
  );
}

/** Step 2 — the brand configuration being built. */
function BuildPanel() {
  return (
    <div className="ae-ui w-full">
      <PanelHead icon={SlidersHorizontal} title="Brand configuration" meta="Applied to every surface">
        <span className="ae-ui-status ae-ui-status--amber">In progress</span>
      </PanelHead>
      <div className="ae-ui-row">
        <span className="ae-ui-key">Domain</span>
        <span className="ae-ui-mono truncate text-white/85">trade.yourbrand.com</span>
      </div>
      <div className="ae-ui-row">
        <span className="ae-ui-key">Primary colour</span>
        <span className="ae-ui-mono flex items-center gap-2 text-white/85">
          <span className="size-3 rounded-[3px]" style={{ background: CLIENT_COLOUR }} aria-hidden />
          {CLIENT_COLOUR}
        </span>
      </div>
      <div className="ae-ui-row">
        <span className="ae-ui-key">Logo</span>
        <span className="ae-ui-mono text-white/85">yourbrand.svg</span>
      </div>
      <div className="ae-ui-row">
        <span className="ae-ui-key">Integrations</span>
        <span className="flex gap-1.5">
          {['PSP', 'KYC', 'CRM'].map((t) => <span key={t} className="ae-ui-tag">{t}</span>)}
        </span>
      </div>
    </div>
  );
}

/** Step 3 — the release checklist, and what keeps running after it. */
function LaunchPanel() {
  const rows = [
    { k: 'Deployment', done: true },
    { k: 'Handover', done: true },
    { k: 'Monitoring', done: false },
    { k: 'Enhancements', done: false },
  ];
  return (
    <div className="ae-ui w-full">
      <PanelHead icon={Rocket} title="Release" meta="Production">
        <span className="ae-ui-status">Live</span>
      </PanelHead>
      {rows.map((r) => (
        <div key={r.k} className="ae-ui-row">
          <span className="flex items-center gap-2.5 text-white/85">
            {r.done ? (
              <span className="grid size-[18px] place-items-center rounded-full bg-[rgba(52,178,176,0.14)] text-[#7fdcd8]" aria-hidden>
                <Check size={11} strokeWidth={2.75} />
              </span>
            ) : (
              <span className="size-[18px] rounded-full border border-dashed border-white/25" aria-hidden />
            )}
            {r.k}
          </span>
          <span className="text-white/50">{r.done ? 'Complete' : 'Ongoing'}</span>
        </div>
      ))}
    </div>
  );
}

const PANELS = [BriefPanel, BuildPanel, LaunchPanel];

function StepCard({ step, index, total, progress }: {
  step: (typeof HOW_IT_WORKS)[number];
  index: number;
  total: number;
  progress: MotionValue<number>;
}) {
  const reduce = useReducedMotion();
  const target = 1 - (total - index - 1) * 0.04;
  const scale = useTransform(progress, [index / total, 1], [1, reduce ? 1 : target]);
  const Panel = PANELS[index] ?? BriefPanel;
  const image = STEP_IMAGES[index];

  return (
    <div
      className="md:sticky md:top-0 md:flex md:h-[100svh] md:items-start md:justify-center md:pt-[var(--stack-pt)]"
      style={{ ['--stack-pt' as string]: `calc(clamp(96px, 16svh, 150px) + ${index * 24}px)` }}
    >
      <motion.div style={{ scale, transformOrigin: '50% 0%' }} className="w-full">
        <div className="ae-card grid grid-cols-1 overflow-hidden md:h-[min(420px,60svh)] md:grid-cols-[1.1fr_1fr]">
          <div className="relative isolate flex min-h-[320px] flex-col justify-between gap-10 p-7 md:min-h-0 md:p-10">
            {image && (
              <>
                <Image
                  src={image}
                  alt=""
                  aria-hidden
                  fill
                  sizes="(min-width: 1180px) 600px, (min-width: 768px) 55vw, 100vw"
                  className="pointer-events-none -z-10 object-cover"
                />
                <div aria-hidden className="pointer-events-none absolute inset-0 -z-10" style={{ background: STEP_SHADE }} />
              </>
            )}
            <div className="flex items-center gap-3">
              <span className="flex gap-1" aria-hidden>
                {Array.from({ length: total }, (_, i) => (
                  <span key={i} className={`h-[3px] w-6 rounded-full ${i <= index ? 'bg-[var(--mk-accent)]' : 'bg-white/15'}`} />
                ))}
              </span>
              <span className="text-[13px] text-white/45">
                <span className="ae-ui-num text-white/75">0{step.n}</span> · {STEP_LABELS[index] ?? `Step ${step.n}`}
              </span>
            </div>
            <div>
              <h3 className="text-[clamp(1.7rem,1.2rem+1.6vw,2.5rem)] font-medium leading-[1.06] tracking-[-0.035em] text-white">{step.title}</h3>
              <p className="mt-3 max-w-[42ch] text-[16px] leading-relaxed text-white/55">{step.body}</p>
            </div>
          </div>
          <div className="ae-dots flex items-center justify-center border-t border-white/[0.06] bg-black/30 p-6 md:border-l md:border-t-0 md:p-10">
            <div className="w-full max-w-[380px]">
              <Panel />
            </div>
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
