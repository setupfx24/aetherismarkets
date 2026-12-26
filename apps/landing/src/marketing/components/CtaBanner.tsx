import Link from 'next/link';
import { ChevronRight } from 'lucide-react';

/**
 * Closing conversion band. Sits above the footer on every marketing page
 * so each one ends with the same next step.
 *
 * 2026-12-21 redesign: the home page's closing beat — a centred headline
 * in a pool of teal light, then the CTA as a full-width gradient pill,
 * with the secondary action as a teal text link beneath it.
 */
export function CtaBanner({
  title, lead, primary, secondary,
}: {
  title: React.ReactNode;
  lead?: React.ReactNode;
  primary: { label: string; href: string };
  secondary?: { label: string; href: string };
}) {
  return (
    <section className="mk-section relative overflow-hidden">
      <div aria-hidden className="ae-spot" style={{ top: '40%', width: 'min(1000px, 120vw)', height: '360px', opacity: 0.2 }} />
      <div className="mk-container relative">
        <div className="mx-auto flex max-w-[920px] flex-col items-center gap-4 text-center">
          <h2 className="mk-h2 max-w-[20ch]">{title}</h2>
          {lead && <p className="mk-lead max-w-[56ch]">{lead}</p>}
          <Link
            href={primary.href}
            className="ae-shine mt-6 flex h-[clamp(72px,4.5rem+2.5vw,120px)] w-full items-center justify-center rounded-[clamp(24px,2.6vw,40px)] text-[clamp(1.3rem,1rem+1.4vw,2.2rem)] font-medium tracking-[-0.03em] text-white transition-transform duration-500 hover:-translate-y-1"
            style={{ background: 'var(--mk-grad)', boxShadow: 'var(--mk-btn-edge), 0 0 0 1px rgba(110,235,222,0.35), 0 30px 90px -25px rgba(24,190,182,0.9), 0 0 120px -30px rgba(45,214,204,0.75)' }}
          >
            <span className="relative z-[2]">{primary.label}</span>
          </Link>
          {secondary && (
            <Link href={secondary.href} className="mk-link mt-2" style={{ fontSize: 'var(--mk-text-body)' }}>
              {secondary.label} <ChevronRight size={17} />
            </Link>
          )}
        </div>
      </div>
    </section>
  );
}
