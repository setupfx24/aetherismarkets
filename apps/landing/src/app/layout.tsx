import type { Metadata, Viewport } from 'next';
import './globals.css';
import { fontVariableClass } from '@/styles/fonts';
import { BRAND_NAME } from '@/lib/brand';

/**
 * Root layout for the marketing site.
 *
 * This is the trader app's root layout with the application wiring removed. The marketing pages are
 * public and static — there is no session, no price socket and no notification stream behind them — so
 * the auth, branding, Google-auth, notification and toast providers that the trader app mounts here
 * have no work to do and are not carried over. What is kept is what the pages actually read: the three
 * CSS-var fonts, the Tailwind layer in globals.css, and the inline theme pin below.
 *
 * Favicon comes from `src/app/icon.png` (Next's file convention), so there is no `metadata.icons`
 * override — one here would beat the file.
 */
export const metadata: Metadata = {
  title: BRAND_NAME,
  description:
    'Aetheris Markets — a software development company building white-label trading platforms, back offices and risk engines for brokers and prop firms.',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  // Pinch-zoom intentionally allowed for WCAG 2.1.4 compliance.
  themeColor: '#000000',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // `fontVariableClass` applies the CSS-var fonts globally; Tailwind binds them in tailwind.config.ts.
    //
    // translate="no" + the matching <meta>: Google Translate injects <font> wrappers around text nodes
    // inside the live tree, and React then trips over the unexpected children on its next commit
    // ("Failed to execute 'removeChild' on 'Node'"), taking the page to error.tsx. Opting the document
    // out of translation is the canonical fix for that collision.
    <html lang="en" translate="no" suppressHydrationWarning className={fontVariableClass}>
      <head>
        <meta name="google" content="notranslate" />
        {/* The marketing site is dark-only. Pinning the theme before first paint stops a flash of a
            light document for a visitor whose stored preference is light. */}
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var d=document.documentElement;d.setAttribute('data-theme','dark');d.classList.add('theme-dark');d.style.backgroundColor='#000000';d.style.color='#ffffff';d.style.colorScheme='dark';}catch(e){document.documentElement.setAttribute('data-theme','dark');document.documentElement.style.backgroundColor='#000000';document.documentElement.style.color='#ffffff';}})();`,
          }}
        />
      </head>
      <body className="min-h-full notranslate" translate="no" suppressHydrationWarning>
        {children}
      </body>
    </html>
  );
}
