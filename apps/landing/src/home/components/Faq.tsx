'use client';

import Link from 'next/link';
import { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Plus } from 'lucide-react';
import { FAQ } from '../data';

/**
 * FAQ — the reference's two-column block: title, a line of copy and a
 * support button on the left; hairline-ruled questions with a plus that
 * turns into a cross on the right.
 */
export function Faq() {
  const [open, setOpen] = useState<number | null>(null);

  return (
    <section id="faq" className="mk-section relative">
      <div className="mk-container grid grid-cols-1 gap-10 md:grid-cols-[0.8fr_1.4fr] md:gap-16">
        <div className="flex flex-col items-start gap-5 md:sticky md:top-32 md:self-start">
          <h2 className="ae-title">FAQ</h2>
          <p className="max-w-[34ch] text-[16px] leading-relaxed text-white/60">
            Common questions about what we build, how delivery works and life after launch. Need more? Our team replies within one business day.
          </p>
          <Link href="/company/contact" className="mk-btn mk-btn--primary">Contact Support</Link>
        </div>

        <div className="border-t border-white/10">
          {FAQ.map((item, i) => {
            const isOpen = open === i;
            return (
              <div key={item.q} className="border-b border-white/10">
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => setOpen(isOpen ? null : i)}
                  className="group flex w-full items-center justify-between gap-6 py-6 text-left"
                >
                  <span className={`text-[clamp(1.05rem,0.95rem+0.4vw,1.3rem)] font-medium tracking-[-0.015em] transition-colors ${isOpen ? 'text-primary' : 'text-white group-hover:text-white/80'}`}>
                    {item.q}
                  </span>
                  <span className={`grid size-9 shrink-0 place-items-center rounded-full transition-all duration-300 ${isOpen ? 'rotate-45 bg-primary text-black' : 'bg-white/[0.07] text-white/70'}`}>
                    <Plus size={18} />
                  </span>
                </button>
                <AnimatePresence initial={false}>
                  {isOpen && (
                    <motion.div
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: 'auto', opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
                      className="overflow-hidden"
                    >
                      <p className="max-w-[62ch] pb-7 pr-12 text-[15px] leading-relaxed text-white/60">{item.a}</p>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
