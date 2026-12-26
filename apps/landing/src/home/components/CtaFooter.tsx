'use client';

import Link from 'next/link';
import { motion } from 'framer-motion';
import { CTA } from '../data';

/**
 * Closing conversion — the reference's giant full-width gradient pill
 * ("Start trading"), with the CTA headline and standfirst above it.
 * The site footer itself is the shared `landing/components/Footer`, so the
 * home page and every inner page end on the same band.
 */
export function StartCta() {
  return (
    <section id="cta" className="relative overflow-hidden" style={{ paddingBlock: 'calc(var(--mk-section-y) * 0.8)' }}>
      <div aria-hidden className="ae-spot" style={{ top: '35%', width: 'min(1000px, 120vw)', height: '380px', opacity: 0.22 }} />
      <div className="mk-container relative flex flex-col items-center text-center">
        <motion.h2
          initial={{ opacity: 0, y: 24 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.6 }}
          transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
          className="ae-title max-w-[18ch]"
        >
          {CTA.headline}
        </motion.h2>
        <motion.p
          initial={{ opacity: 0, y: 16 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.6 }}
          transition={{ delay: 0.1, duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
          className="ae-sub mt-4 max-w-[52ch]"
        >
          {CTA.sub}
        </motion.p>

        <motion.div
          initial={{ opacity: 0, y: 30, scale: 0.96 }}
          whileInView={{ opacity: 1, y: 0, scale: 1 }}
          viewport={{ once: true, amount: 0.6 }}
          transition={{ delay: 0.15, duration: 0.8, ease: [0.22, 1, 0.36, 1] }}
          className="mt-10 w-full max-w-[920px]"
        >
          <Link
            href={CTA.href}
            className="ae-shine group flex h-[clamp(84px,6rem+3vw,152px)] w-full items-center justify-center rounded-[clamp(28px,3vw,48px)] text-[clamp(1.5rem,1rem+2vw,2.6rem)] font-medium tracking-[-0.035em] text-white transition-[transform,box-shadow] duration-500 hover:-translate-y-1"
            style={{ background: 'var(--mk-grad)', boxShadow: 'var(--mk-btn-edge), 0 0 0 1px rgba(110,235,222,0.35), 0 30px 90px -25px rgba(24,190,182,0.9), 0 0 120px -30px rgba(45,214,204,0.75)' }}
          >
            <span className="relative z-[2]">{CTA.primary}</span>
          </Link>
        </motion.div>
      </div>
    </section>
  );
}
