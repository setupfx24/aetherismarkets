import Image from 'next/image';
import Link from 'next/link';
import { clsx } from 'clsx';
import { ChevronRight } from 'lucide-react';

/**
 * Standard hero for inner marketing pages (markets, products, services,
 * company, legal). The homepage keeps its own bespoke hero; every other
 * page uses this so inner pages open consistently.
 *
 * 2026-12-21 redesign: black canvas under a soft cone of green light,
 * a centred medium-weight headline, the gradient CTA with a green text
 * link beneath it, and — when the page has artwork — the image framed as
 * a device screen tipped back in space, as on the home page.
 */
export function PageHero({
  kicker, title, lead, primary, secondary, children, className, media, mediaRatio = '21x9', image,
}: {
  kicker?: string;
  title: React.ReactNode;
  lead?: React.ReactNode;
  primary?: { label: string; href: string };
  secondary?: { label: string; href: string };
  children?: React.ReactNode;
  className?: string;
  /** Caption for a reserved image area under the hero. Omit for no image. */
  media?: string;
  mediaRatio?: '16x9' | '21x9' | '3x2';
  /** Real artwork for that area. Takes precedence over `media`, and is
   *  rendered at its own ratio so the source is never cropped. */
  image?: {
    src: string;
    alt: string;
    width: number;
    height: number;
    priority?: boolean;
  };
}) {
  const hasMedia = Boolean(image || media);

  return (
    <header className={clsx('relative overflow-hidden', className)}>
      <div aria-hidden className="ae-beam" style={{ opacity: 0.55, height: '90%' }} />
      <div aria-hidden className="ae-spot" style={{ top: '-18%', width: 'min(900px, 120vw)', height: '420px', opacity: 0.32 }} />
      <div
        className="mk-container relative"
        style={{
          paddingTop: 'clamp(8rem, 5.5rem + 6vw, 10.5rem)',
          paddingBottom: hasMedia ? 'var(--mk-space-8)' : 'calc(var(--mk-section-y) * 0.8)',
        }}
      >
        <div className="mx-auto flex max-w-3xl flex-col items-center gap-5 text-center">
          {kicker && <span className="mk-kicker">{kicker}</span>}
          <h1 className="mk-h1">{title}</h1>
          {lead && <p className="mk-lead" style={{ maxWidth: '58ch' }}>{lead}</p>}
          {(primary || secondary) && (
            <div className="flex flex-col items-center gap-4 pt-2 sm:flex-row sm:gap-5">
              {primary && (
                <Link href={primary.href} className="mk-btn mk-btn--primary mk-btn--lg">
                  {primary.label}
                </Link>
              )}
              {secondary && (
                <Link href={secondary.href} className="mk-link" style={{ fontSize: 'var(--mk-text-body)' }}>
                  {secondary.label}
                  <ChevronRight size={17} />
                </Link>
              )}
            </div>
          )}
          {children}
        </div>
      </div>

      {hasMedia && (
        <div className="ae-stage relative mx-auto w-full" style={{ maxWidth: '1180px', paddingInline: 'var(--mk-gutter)', paddingBottom: 'var(--mk-section-y)' }}>
          <div className="ae-screen" style={{ transform: 'rotateX(12deg)', transformOrigin: '50% 0%' }}>
            <div className="ae-screen-inner">
              {image ? (
                <Image
                  src={image.src}
                  alt={image.alt}
                  width={image.width}
                  height={image.height}
                  priority={image.priority}
                  sizes="(max-width: 1180px) 100vw, 1140px"
                  className="block h-auto w-full"
                />
              ) : (
                <div className={clsx('mk-media', `mk-media--ratio-${mediaRatio}`)} style={{ borderRadius: 0, border: 0 }}>
                  {media}
                </div>
              )}
            </div>
          </div>
          <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-1/3" style={{ background: 'linear-gradient(180deg, rgba(0,0,0,0) 0%, #000 90%)' }} />
        </div>
      )}
    </header>
  );
}
