import Image from 'next/image';
import Link from 'next/link';
import { Check, Globe, Zap, BarChart3, Bell } from 'lucide-react';
import { Section, SectionHeading, PageHero, FeatureGrid, CtaBanner } from '@/marketing/components';
import { BRAND_NAME } from '@/lib/brand';

/**
 * Platforms → Web. Restyled onto the shared marketing design system.
 * Copy carried over from the previous landing component; the old
 * react-router links are now real Next links.
 */

const HIGHLIGHTS = [
  'Full TradingView chart integration',
  'One-click order execution',
  'Real-time news feed',
  'Portfolio & margin tracker',
  'Mobile-optimized interface',
  'Advanced order types',
  'Watchlist management',
  'Trade history & analytics',
  'Multi-language support',
  'Secure SSL encryption',
];

export default function WebPlatformPage() {
  return (
    <main>
      <PageHero
        kicker="Web Platform"
        title={`The ${BRAND_NAME} Web Trading Platform — Browser-Based, White-Label`}
        lead="A browser-based trading terminal we build for your brokerage. No downloads for your clients — they launch it from any browser, under your brand."
        primary={{ label: 'Book a demo', href: '/company/contact' }}
        secondary={{ label: 'View platforms', href: '/platforms/web' }}
      />

      <Section raised>
        <SectionHeading kicker="Features" title="Everything You Need in One Platform" />
        <FeatureGrid
          className="mt-12"
          columns={4}
          items={[
            { icon: Globe,     title: 'Browser-Based Trading',  body: 'No downloads required. Your clients access their accounts from any device with a web browser.' },
            { icon: BarChart3, title: 'TradingView Integration', body: 'Full TradingView chart integration with 100+ indicators and drawing tools.' },
            { icon: Zap,       title: 'One-Click Execution',    body: 'A lightning-fast order execution engine, built into the platform.' },
            { icon: Bell,      title: 'Real-Time Alerts',       body: 'Price alerts and instant notifications on market movements, built in.' },
          ]}
        />
      </Section>

      <Section>
        <div className="grid lg:grid-cols-2 gap-8 items-center">
          <div className="flex flex-col gap-4 items-start">
            <span className="mk-kicker">Simplified</span>
            <h2 className="mk-h2">Professional Trading, Simplified</h2>
            <p className="mk-lead">
              The web platform combines powerful features with an intuitive interface. Whether
              your clients are new or experienced traders, they get everything they need — under
              your brand.
            </p>
            <ul className="flex flex-col gap-2.5 mt-2">
              {HIGHLIGHTS.map((highlight) => (
                <li key={highlight} className="flex items-start gap-3 mk-body">
                  <Check size={18} className="shrink-0 mt-1" style={{ color: 'var(--mk-accent)' }} />
                  <span>{highlight}</span>
                </li>
              ))}
            </ul>
          </div>

          <article className="mk-card overflow-hidden" style={{ padding: 0 }}>
            <div className="aspect-video overflow-hidden">
              <Image
                src="/images/img_asses.png"
                alt={`Trader using the ${BRAND_NAME} web platform on a desktop monitor`}
                width={1662}
                height={946}
                sizes="(max-width: 1024px) 100vw, 600px"
                className="w-full h-full object-cover"
              />
            </div>
            <div className="flex flex-col gap-4" style={{ padding: 'var(--mk-space-6)' }}>
              <h3 className="mk-h3">Access Anywhere</h3>
              <p className="mk-body">
                Your clients trade from desktop, laptop, tablet, or smartphone. Accounts sync
                seamlessly across all devices.
              </p>
              <Link href="/company/contact" className="mk-btn mk-btn--primary w-full">
                Book a demo
              </Link>
            </div>
          </article>
        </div>
      </Section>

      <CtaBanner
        title="Launch Your Web Platform in Weeks"
        lead="A browser-based terminal for your clients — no downloads, no installations — built and delivered under your brand."
        primary={{ label: 'Book a demo', href: '/company/contact' }}
        secondary={{ label: 'View platforms', href: '/platforms/web' }}
      />
    </main>
  );
}
