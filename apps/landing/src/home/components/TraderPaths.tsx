'use client';

import Link from 'next/link';
import Image from 'next/image';
import { motion } from 'framer-motion';
import { ChevronRight } from 'lucide-react';
import { TRADER_PATHS } from '../data';

/**
 * "Everything a trading business needs" — two audience cards (brokers,
 * prop firms), each a toned photo header over a list of deep links.
 * Photography is interim (assets/photos), toned into the dark palette.
 */
const PHOTOS = ['/images/aetheris/photo-skyscrapers.webp', '/images/aetheris/photo-crypto.webp'];

export function TraderPaths() {
  return (
    <section className="mk-section relative">
      <div className="mk-container">
        <motion.div
          initial={{ opacity: 0, y: 24 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.5 }}
          transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
          className="mx-auto max-w-3xl text-center"
        >
          <h2 className="ae-title">Everything a trading business <span className="mk-accent-text">needs</span></h2>
        </motion.div>

        <div className="mt-[clamp(2.5rem,2rem+2vw,4rem)] grid grid-cols-1 gap-4 md:grid-cols-2">
          {TRADER_PATHS.map(({ heading, links }, i) => (
            <motion.div
              key={heading}
              initial={{ opacity: 0, y: 30 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.25 }}
              transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1], delay: 0.08 * i }}
              className="ae-card ae-card--hover group flex flex-col"
            >
              <div className="mk-photo-tint relative h-[220px] overflow-hidden sm:h-[260px]">
                <Image
                  src={PHOTOS[i] ?? PHOTOS[0]!}
                  alt=""
                  aria-hidden
                  fill
                  sizes="(max-width: 768px) 100vw, 580px"
                  className="mk-photo-tone object-cover transition-transform duration-[1200ms] ease-out group-hover:scale-[1.05]"
                />
                <h3 className="absolute bottom-6 left-7 z-10 text-[clamp(1.8rem,1.3rem+1.6vw,2.6rem)] font-medium tracking-[-0.035em] text-white md:left-9">
                  {heading}
                </h3>
              </div>
              <ul className="flex flex-col p-3 md:p-4">
                {links.map(({ label, href }) => (
                  <li key={href + label}>
                    <Link
                      href={href}
                      className="flex items-center justify-between rounded-2xl px-4 py-4 text-[16px] text-white/85 transition-colors hover:bg-white/[0.05] hover:text-white md:px-5"
                    >
                      {label}
                      <span className="grid size-8 place-items-center rounded-full bg-white/[0.07] text-primary transition-transform group-hover:translate-x-0.5">
                        <ChevronRight size={16} />
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </motion.div>
          ))}
        </div>
      </div>
    </section>
  );
}
