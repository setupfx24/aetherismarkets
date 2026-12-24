'use client';

import { useRef } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { motion, useScroll, useTransform, useReducedMotion } from 'framer-motion';
import { Check, ChevronRight, Download, Globe, LayoutDashboard, Users } from 'lucide-react';
import { APK_HREF, PLATFORM_FEATURES } from '../data';
import { BRAND_NAME } from '@/lib/brand';

/** Rising columns behind the phone — left/right position, height (%). */
const BARS: [number, number][] = [
  [4, 34], [14, 52], [24, 44], [70, 58], [80, 72], [90, 88],
];

export function PlatformShowcase() {
  const ref = useRef<HTMLDivElement>(null);
  const reduce = useReducedMotion();
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start end', 'end start'] });
  const phoneY = useTransform(scrollYProgress, [0, 1], reduce ? [0, 0] : [40, -40]);
  const barsY = useTransform(scrollYProgress, [0, 1], reduce ? [0, 0] : [60, -20]);

  return (
    <section id="platforms" className="mk-section mk-section--tight-top relative overflow-hidden">
      <div className="mk-container">
        <div ref={ref} className="grid grid-cols-1 items-center gap-12 lg:grid-cols-[1fr_1.05fr] lg:gap-6">
          <motion.div
            initial={{ opacity: 0, y: 24 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.4 }}
            transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
            className="flex flex-col items-start gap-6"
          >
            <span className="mk-kicker">Every surface</span>
            <h2 className="ae-title max-w-[14ch]">
              One platform, <span className="mk-accent-text">every surface</span>
            </h2>
            <ul className="flex flex-col gap-3.5">
              {PLATFORM_FEATURES.map((feature, i) => (
                <motion.li
                  key={feature}
                  initial={{ opacity: 0, x: -12 }}
                  whileInView={{ opacity: 1, x: 0 }}
                  viewport={{ once: true, amount: 0.6 }}
                  transition={{ duration: 0.5, delay: 0.08 * i, ease: [0.22, 1, 0.36, 1] }}
                  className="flex items-start gap-3"
                >
                  <span className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-full text-white" style={{ background: 'var(--mk-grad)', boxShadow: '0 0 14px rgba(32,201,192,0.5)' }} aria-hidden>
                    <Check size={14} strokeWidth={3} />
                  </span>
                  <span className="text-[17px] leading-snug text-white/85">{feature}</span>
                </motion.li>
              ))}
            </ul>
            <div className="flex flex-wrap items-center gap-3 pt-2">
              <Link href="/platforms/web" className="mk-btn mk-btn--primary mk-btn--lg">Explore platforms</Link>
              <a href={APK_HREF} download className="mk-btn mk-btn--ghost mk-btn--lg">
                <Download size={16} /> Download App
              </a>
            </div>
          </motion.div>

          {/* Phone mockup (mock2.png, transparent) in front of rising 3D columns,
              lit from below. object-contain inside an inset box, so no edge of
              either phone is ever cropped at any screen size. */}
          <div className="relative mx-auto h-[560px] w-full max-w-[560px] sm:h-[640px]">
            <motion.div aria-hidden className="ae-bars" style={{ y: barsY }}>
              {BARS.map(([left, h], i) => (
                <span key={i} style={{ left: `${left}%`, height: `${h}%` }} />
              ))}
            </motion.div>
            <div aria-hidden className="ae-spot" style={{ bottom: '-10%', width: '90%', height: '50%', opacity: 0.5 }} />
            <motion.div style={{ y: phoneY }} className="absolute inset-[2%]">
              <div className="ae-float-slow relative h-full w-full">
                <Image
                  src="/images/aetheris/mock2.png"
                  alt={`${BRAND_NAME} mobile app: dashboard and XAUUSD trading screen`}
                  fill
                  sizes="(min-width: 1024px) 460px, 90vw"
                  className="object-contain"
                />
              </div>
            </motion.div>
          </div>
        </div>

        {/* Device cards — the reference's "Trade on any device". */}
        <div className="mt-[clamp(3rem,2rem+4vw,6rem)] grid grid-cols-1 gap-4 md:grid-cols-2">
          <motion.div
            initial={{ opacity: 0, y: 30 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.3 }}
            transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
            className="ae-card ae-card--lamp group flex min-h-[460px] flex-col p-7 md:p-9"
          >
            <h3 className="text-[28px] font-medium tracking-[-0.03em]">Web &amp; desktop</h3>
            <p className="mt-2 max-w-[38ch] text-[15px] leading-relaxed text-white/60">{PLATFORM_FEATURES[0]}, with the back office your team runs the business from.</p>
            <div className="mt-5 flex flex-wrap gap-2">
              <Link href="/platforms/web" className="ae-pill"><Globe size={15} /> Web terminal <ChevronRight size={14} className="text-white/50" /></Link>
              <Link href="/platforms/super-admin" className="ae-pill"><LayoutDashboard size={15} /> Back office <ChevronRight size={14} className="text-white/50" /></Link>
              <Link href="/platforms/copy-trading" className="ae-pill"><Users size={15} /> Copy trading <ChevronRight size={14} className="text-white/50" /></Link>
            </div>
            {/* Laptop render (mock3.png, transparent), bled to the card's sides
                and bottom so the rock base sits on the card edge. */}
            <div className="relative -mx-7 -mb-7 mt-auto pt-6 md:-mx-9 md:-mb-9">
              <div aria-hidden className="ae-mock-backlight" style={{ left: '12%', right: '12%', top: '-4%', height: '82%' }} />
              <Image
                src="/images/aetheris/mock3.png"
                alt={`${BRAND_NAME} web terminal on a laptop: XAUUSD chart, market watch and order ticket`}
                width={1672}
                height={941}
                sizes="(min-width: 768px) 50vw, 100vw"
                className="ae-mock relative h-auto w-full origin-bottom transition-transform duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-[1.03]"
              />
            </div>
          </motion.div>

          <motion.div
            initial={{ opacity: 0, y: 30 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.3 }}
            transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1], delay: 0.08 }}
            className="ae-card ae-card--lamp group flex min-h-[460px] flex-col p-7 md:p-9"
          >
            <h3 className="text-[28px] font-medium tracking-[-0.03em]">Mobile</h3>
            <p className="mt-2 max-w-[38ch] text-[15px] leading-relaxed text-white/60">Charting, orders and account management in your clients&apos; pocket — the same account model as the web.</p>
            <div className="mt-5 flex flex-wrap gap-2">
              <a href={APK_HREF} download className="ae-pill"><Download size={15} /> Android APK <ChevronRight size={14} className="text-white/50" /></a>
              <Link href="/download" className="ae-pill">All downloads <ChevronRight size={14} className="text-white/50" /></Link>
            </div>
            {/* Phone pair (mock2.png, transparent), anchored at the top and left
                to run past the card's bottom edge, which crops it. */}
            <div className="relative mt-8 min-h-[280px] flex-1 sm:min-h-[300px]">
              <div aria-hidden className="ae-mock-backlight" style={{ left: '16%', right: '-2%', top: '-4%', height: '115%' }} />
              <Image
                src="/images/aetheris/mock2.png"
                alt={`${BRAND_NAME} mobile app: dashboard and XAUUSD trading screen`}
                width={1049}
                height={1500}
                sizes="(min-width: 768px) 420px, 88vw"
                className="ae-mock ae-mock--side absolute left-1/2 top-0 h-auto w-[min(88%,420px)] max-w-none origin-top -translate-x-1/2 transition-transform duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-[1.03]"
              />
            </div>
          </motion.div>
        </div>
      </div>
    </section>
  );
}
