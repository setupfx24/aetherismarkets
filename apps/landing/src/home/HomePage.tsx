'use client';

import './styles.css';
import { Navbar } from './components/Navbar';
import { Hero } from './components/Hero';
import { MarketsGrid } from './components/MarketsGrid';
import { PlatformShowcase } from './components/PlatformShowcase';
import { Pourquoi } from './components/Pourquoi';
import { TraderPaths } from './components/TraderPaths';
import { Stats } from './components/Stats';
import { JoinPanel } from './components/JoinPanel';
import { StartCta } from './components/CtaFooter';
import { Faq } from './components/Faq';
import Footer from '@/landing/components/Footer';

/**
 * Public marketing home.
 *
 * Section order follows the dark reference layout (2026-12-21):
 *
 *   1. Hero              headline, CTA + text link, 3D product shot that
 *                        flattens on scroll, trust points, live ticker
 *   2. MarketsGrid       capabilities as stacked, pinned photo cards with
 *                        floating glass panels ("trading modes")
 *   3. PlatformShowcase  phone over rising columns + web / mobile device
 *                        cards ("discover" + "trade on any device")
 *   4. Pourquoi          benefits bento incl. the white-label offer
 *                        ("why traders prefer")
 *   5. TraderPaths       brokers / prop firms audience cards
 *   6. Stats             giant chrome "2010" in a teal spotlight with the
 *                        company facts as pills ("years of excellence")
 *   7. JoinPanel         the three delivery steps as stacked cards
 *                        ("knowledge base")
 *   8. StartCta          giant gradient call to action
 *   9. Faq               two-column FAQ
 *  10. Footer            shared site footer
 */
export default function BrandHomePage() {
  return (
    <div className="brand-home ae-canvas">
      <Navbar />
      <main>
        <Hero />
        <MarketsGrid />
        <PlatformShowcase />
        <Pourquoi />
        <TraderPaths />
        <Stats />
        <JoinPanel />
        <StartCta />
        <Faq />
      </main>
      <Footer />
    </div>
  );
}
