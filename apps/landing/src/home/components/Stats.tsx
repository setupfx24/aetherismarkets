'use client';

import { useEffect, useRef, useState } from 'react';
import { motion, useInView, useScroll, useTransform, useReducedMotion } from 'framer-motion';
import { SOCIAL_PROOF, STATS } from '../data';

/**
 * The reference's "12 years of excellence": a giant extruded chrome
 * numeral standing in a cone of green light, with a row of pills beneath
 * it that highlight one after another.
 *
 * COMPLIANCE NOTE: every figure here comes from `STATS` in data.ts — the
 * site's existing company facts. The reference fills its pill row with
 * awards; we have none to cite, so the row carries those facts instead.
 * Do not add a number or an award without a verifiable source.
 */
const YEAR = (STATS.find((s) => /since/i.test(s.value))?.value.match(/\d{4}/)?.[0]) ?? '2010';

export function Stats() {
  const ref = useRef<HTMLDivElement>(null);
  const inView = useInView(ref, { amount: 0.4 });
  const reduce = useReducedMotion();
  const [active, setActive] = useState(0);

  const { scrollYProgress } = useScroll({ target: ref, offset: ['start end', 'end start'] });
  const numY = useTransform(scrollYProgress, [0, 1], reduce ? [0, 0] : [50, -50]);
  const light = useTransform(scrollYProgress, [0.15, 0.45], [0, 1]);

  useEffect(() => {
    if (!inView || reduce) return;
    const t = setInterval(() => setActive((a) => (a + 1) % STATS.length), 2400);
    return () => clearInterval(t);
  }, [inView, reduce]);

  return (
    <section ref={ref} className="relative overflow-hidden" style={{ paddingBlock: 'var(--mk-section-y)' }}>
      {/* the light */}
      <motion.div aria-hidden className="ae-beam" style={{ opacity: light }} />
      <motion.div aria-hidden className="ae-spot" style={{ top: '38%', width: 'min(900px, 110vw)', height: '420px', opacity: light }} />
      <div aria-hidden className="ae-floor" />

      <div className="mk-container relative flex flex-col items-center text-center">
        <motion.h2
          initial={{ opacity: 0, y: 24 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.6 }}
          transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
          className="ae-title"
        >
          A platform traders <span className="mk-accent-text">rely on</span>
        </motion.h2>
        <p className="ae-sub mt-4 max-w-[46ch]">{SOCIAL_PROOF.ratingLabel} — {SOCIAL_PROOF.ratingSub}.</p>

        <motion.div style={{ y: numY }} className="relative mt-[clamp(2rem,1rem+4vw,4.5rem)] select-none" aria-hidden>
          <span className="ae-chrome ae-chrome--lit text-[clamp(7rem,3rem+20vw,19rem)]">{YEAR}</span>
          {/* reflection on the floor */}
          <span
            className="ae-chrome pointer-events-none absolute left-0 right-0 top-full text-[clamp(7rem,3rem+20vw,19rem)] opacity-[0.12]"
            style={{ transform: 'scaleY(-0.55)', transformOrigin: 'top', filter: 'blur(3px)', WebkitMaskImage: 'linear-gradient(180deg, #000 0%, transparent 70%)', maskImage: 'linear-gradient(180deg, #000 0%, transparent 70%)' }}
          >
            {YEAR}
          </span>
        </motion.div>
        <span className="sr-only">Building trading technology since {YEAR}.</span>

        <div className="relative z-10 mt-20 grid md:mt-[clamp(2rem,1rem+3vw,4rem)] w-full max-w-[980px] grid-cols-2 gap-x-4 gap-y-8 md:grid-cols-4">
          {STATS.map((s, i) => {
            const on = i === active;
            return (
              <button
                key={s.label}
                type="button"
                onMouseEnter={() => setActive(i)}
                onFocus={() => setActive(i)}
                className="flex flex-col items-center gap-3 outline-none"
              >
                <span
                  className="rounded-full px-5 py-2 text-[clamp(1.1rem,0.9rem+0.8vw,1.6rem)] font-semibold tracking-[-0.03em] transition-all duration-500"
                  style={on
                    ? { background: '#fff', color: '#000', boxShadow: '0 0 30px rgba(255,255,255,0.35)' }
                    : { background: 'rgba(255,255,255,0.12)', color: 'rgba(255,255,255,0.55)' }}
                >
                  {s.value}
                </span>
                <span className={`max-w-[18ch] text-[14px] leading-snug transition-colors duration-500 ${on ? 'text-white' : 'text-white/40'}`}>
                  {s.label}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}
