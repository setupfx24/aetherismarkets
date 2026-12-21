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

function Phone({ src, alt, className, priority }: { src: string; alt: string; className?: string; priority?: boolean }) {
  return (
    <div className={`ae-phone ${className ?? ''}`}>
      <div className="ae-phone-screen">
        <Image src={src} alt={alt} fill sizes="320px" priority={priority} className="object-cover object-top" />
      </div>
    </div>
  );
}

export function PlatformShowcase() {
  const ref = useRef<HTMLDivElement>(null);
  const reduce = useReducedMotion();
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start end', 'end start'] });
  const phoneY = useTransform(scrollYProgress, [0, 1], reduce ? [0, 0] : [80, -80]);
  const backY = useTransform(scrollYProgress, [0, 1], reduce ? [0, 0] : [120, -40]);
  const barsY = useTransform(scrollYProgress, [0, 1], reduce ? [0, 0] : [60, -20]);

  return (
    <section id="platforms" className="mk-section relative overflow-hidden">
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
                  <span className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-full text-black" style={{ background: 'var(--mk-grad)', boxShadow: '0 0 14px rgba(46,255,110,0.5)' }} aria-hidden>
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

          {/* Phone in front of rising 3D columns, lit from below. */}
          <div className="relative mx-auto h-[560px] w-full max-w-[560px] sm:h-[640px]">
            <motion.div aria-hidden className="ae-bars" style={{ y: barsY }}>
              {BARS.map(([left, h], i) => (
                <span key={i} style={{ left: `${left}%`, height: `${h}%` }} />
              ))}
            </motion.div>
            <div aria-hidden className="ae-spot" style={{ bottom: '-10%', width: '90%', height: '50%', opacity: 0.5 }} />
            <motion.div style={{ y: backY }} className="absolute left-[8%] top-[16%] w-[38%]">
              <div className="rotate-[-9deg] opacity-80">
                <Phone src="/images/aetheris/client-area-mobile.webp" alt={`${BRAND_NAME} client area on mobile`} />
              </div>
            </motion.div>
            <motion.div style={{ y: phoneY }} className="absolute left-[36%] top-[6%] w-[48%]">
              <div className="ae-float-slow">
                <div className="rotate-[4deg]">
                  <Phone src="/images/aetheris/terminal-mobile.webp" alt={`${BRAND_NAME} trading terminal on mobile with a live chart and order buttons`} />
                </div>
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
            className="ae-card ae-card--lamp flex min-h-[460px] flex-col p-7 md:p-9"
          >
            <h3 className="text-[28px] font-medium tracking-[-0.03em]">Web &amp; desktop</h3>
            <p className="mt-2 max-w-[38ch] text-[15px] leading-relaxed text-white/60">{PLATFORM_FEATURES[0]}, with the back office your team runs the business from.</p>
            <div className="mt-5 flex flex-wrap gap-2">
              <Link href="/platforms/web" className="ae-pill"><Globe size={15} /> Web terminal <ChevronRight size={14} className="text-white/50" /></Link>
              <Link href="/platforms/super-admin" className="ae-pill"><LayoutDashboard size={15} /> Back office <ChevronRight size={14} className="text-white/50" /></Link>
              <Link href="/platforms/copy-trading" className="ae-pill"><Users size={15} /> Copy trading <ChevronRight size={14} className="text-white/50" /></Link>
            </div>
            <div className="relative mt-auto h-[220px] pt-8 sm:h-[260px]">
              <div className="absolute left-0 top-10 w-[78%] overflow-hidden rounded-xl shadow-[0_30px_60px_rgba(0,0,0,0.9)] ring-1 ring-white/10" style={{ transform: 'perspective(1200px) rotateY(14deg) rotateX(6deg)' }}>
                <Image src="/images/aetheris/back-office.webp" alt={`${BRAND_NAME} back office command center`} width={1200} height={750} className="h-auto w-full" />
              </div>
              <div className="absolute right-0 top-2 w-[74%] overflow-hidden rounded-xl shadow-[0_30px_60px_rgba(0,0,0,0.9)] ring-1 ring-white/15" style={{ transform: 'perspective(1200px) rotateY(-12deg) rotateX(6deg)' }}>
                <Image src="/images/aetheris/client-area.webp" alt={`${BRAND_NAME} client area dashboard`} width={1200} height={750} className="h-auto w-full" />
              </div>
            </div>
          </motion.div>

          <motion.div
            initial={{ opacity: 0, y: 30 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.3 }}
            transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1], delay: 0.08 }}
            className="ae-card ae-card--lamp flex min-h-[460px] flex-col p-7 md:p-9"
          >
            <h3 className="text-[28px] font-medium tracking-[-0.03em]">Mobile</h3>
            <p className="mt-2 max-w-[38ch] text-[15px] leading-relaxed text-white/60">Charting, orders and account management in your clients&apos; pocket — the same account model as the web.</p>
            <div className="mt-5 flex flex-wrap gap-2">
              <a href={APK_HREF} download className="ae-pill"><Download size={15} /> Android APK <ChevronRight size={14} className="text-white/50" /></a>
              <Link href="/download" className="ae-pill">All downloads <ChevronRight size={14} className="text-white/50" /></Link>
            </div>
            <div className="relative mt-auto h-[240px] sm:h-[270px]">
              <div className="absolute bottom-[-48%] left-[16%] w-[34%] rotate-[-8deg]">
                <Phone src="/images/aetheris/client-area-mobile.webp" alt="" />
              </div>
              <div className="absolute bottom-[-40%] right-[16%] w-[36%] rotate-[7deg]">
                <Phone src="/images/aetheris/terminal-mobile.webp" alt="" />
              </div>
            </div>
          </motion.div>
        </div>
      </div>
    </section>
  );
}
