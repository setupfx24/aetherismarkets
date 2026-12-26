import Link from 'next/link'
import { Facebook, Instagram, Linkedin, Youtube, Mail, Cookie, Download, ChevronRight, ArrowUpRight } from 'lucide-react'
import { openCookieSettings } from '@/home/components/CookieConsent'
import { APK_HREF, BRAND as HOME_BRAND } from '@/home/data'
import { BRAND_NAME, BRAND_DOMAIN, BRAND_LOGO_LIGHT, BRAND_SUPPORT_EMAIL, BRAND_COPYRIGHT } from '@/lib/brand'

/**
 * Site footer — one band shared by the home page and every inner page.
 *
 * 2026-12-21 redesign, after the reference: a social row and an app card
 * on top, five link columns, then the disclaimer, legal links and the
 * fine print, on a band that lifts from black to graphite.
 */
const columns = {
  Platforms: [
    { name: 'Global Trading Platform', path: '/platforms/web' },
    { name: 'Copy Trading',            path: '/platforms/copy-trading' },
    { name: 'IB Management',           path: '/platforms/ib-management' },
    { name: 'Prop Trading',            path: '/platforms/prop-trading' },
    { name: 'Liquidity',               path: 'https://liquidity.aetherismarkets.com', external: true },
  ],
  'Back Office': [
    { name: 'Admin & Back Office', path: '/platforms/super-admin' },
    { name: 'Download',            path: '/download' },
  ],
  Solutions: [
    { name: 'Market Research',       path: '/services/market-research' },
    { name: 'Portfolio Management',  path: '/services/portfolio-management' },
    { name: 'Education',             path: '/services/education' },
  ],
  Resources: [
    { name: 'Guides',       path: '/academy/pdfs' },
    { name: 'Blog',         path: '/academy/blogs' },
    { name: 'Tutorials',    path: '/education/tutorials' },
    { name: 'How it Works', path: '/how-it-works' },
  ],
  Company: [
    { name: 'About Us',  path: '/company/about' },
    { name: 'Contact',   path: '/company/contact' },
    { name: 'Careers',   path: '/careers' },
    { name: 'FAQ',       path: '/faq' },
  ],
}

const socials = [
  { icon: Facebook,  href: `https://${BRAND_DOMAIN}`, label: 'Facebook' },
  { icon: Instagram, href: `https://${BRAND_DOMAIN}`, label: 'Instagram' },
  { icon: Linkedin,  href: `https://${BRAND_DOMAIN}`, label: 'LinkedIn' },
  { icon: Youtube,   href: `https://${BRAND_DOMAIN}`, label: 'YouTube' },
]

const BRAND_TAGLINE = HOME_BRAND.tagline

export default function Footer() {
  return (
    <footer
      className="mk relative overflow-hidden"
      style={{ background: 'var(--ae-footer, linear-gradient(180deg, #000000 0%, #0b0b0b 30%, #161616 100%))', color: '#ffffff' }}
    >
      <div className="mk-container relative" style={{ paddingTop: 'clamp(3.5rem, 2.5rem + 3vw, 6rem)', paddingBottom: '2.5rem' }}>
        {/* Top: socials + app card */}
        <div className="flex flex-col items-start justify-between gap-8 border-b border-white/[0.08] pb-12 md:flex-row md:items-center">
          <div className="flex flex-col gap-5">
            <Link href="/" className="inline-block" aria-label={`${BRAND_NAME} home`}>
              {BRAND_LOGO_LIGHT ? (
                <img src={BRAND_LOGO_LIGHT} alt={BRAND_NAME} className="h-6 w-auto" />
              ) : (
                <span className="text-2xl font-semibold tracking-tight text-white">{BRAND_NAME}</span>
              )}
            </Link>
            <div>
              <div className="text-[17px] font-medium leading-tight text-white">Follow us<br />on social media</div>
              <div className="mt-4 flex items-center gap-2">
                {socials.map(({ icon: Icon, href, label }) => (
                  <a
                    key={label}
                    href={href}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={label}
                    className="grid size-10 place-items-center rounded-xl bg-white/[0.07] text-white/75 ring-1 ring-white/[0.08] transition-colors hover:bg-white/[0.12] hover:text-[#34b2b0]"
                  >
                    <Icon size={17} />
                  </a>
                ))}
              </div>
            </div>
          </div>

          <a
            href={APK_HREF}
            download
            className="group flex w-full max-w-[400px] items-center gap-4 rounded-[22px] p-3 pr-5 ring-1 ring-white/[0.08] transition-colors hover:bg-white/[0.04]"
            style={{ background: 'radial-gradient(90% 120% at 0% 50%, rgba(32,201,192,0.18) 0%, rgba(32,201,192,0) 60%), #0e0e0e' }}
          >
            <span className="grid size-[76px] shrink-0 place-items-center rounded-2xl bg-black ring-1 ring-white/10">
              <img src="/images/aetheris/aetheris-symbol-on-dark.png" alt="" aria-hidden className="h-9 w-auto" />
            </span>
            <span className="min-w-0">
              <span className="block text-[17px] font-medium leading-snug text-white">{BRAND_TAGLINE}</span>
              <span className="mt-1 inline-flex items-center gap-1 text-[14px] font-medium text-[#34b2b0]">
                <Download size={14} /> Download App <ChevronRight size={14} className="transition-transform group-hover:translate-x-0.5" />
              </span>
            </span>
          </a>
        </div>

        {/* Link columns */}
        <div className="grid grid-cols-2 gap-x-6 gap-y-10 py-12 sm:grid-cols-3 lg:grid-cols-5">
          {Object.entries(columns).map(([heading, links]) => (
            <div key={heading}>
              <h3 className="mb-4 text-[17px] font-medium tracking-[-0.01em] text-white">{heading}</h3>
              <ul className="flex flex-col gap-2.5">
                {links.map((link) => (
                  <li key={link.path}>
                    {link.external ? (
                      <a href={link.path} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[14px] text-white/55 transition-colors hover:text-white">
                        {link.name} <ArrowUpRight size={12} />
                      </a>
                    ) : (
                      <Link href={link.path} className="text-[14px] text-white/55 transition-colors hover:text-white">
                        {link.name}
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        {/* Fine print */}
        <div className="border-t border-white/[0.08] pt-8">
          <div className="flex flex-col justify-between gap-4 md:flex-row md:items-center">
            <p className="text-[14px] text-white/70">{BRAND_COPYRIGHT}</p>
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
              {[
                { name: 'Privacy Policy',   href: '/privacy' },
                { name: 'Terms of Service', href: '/terms' },
                { name: 'Disclaimer',       href: '/risk' },
              ].map((doc) => (
                <a key={doc.name} href={doc.href} target="_blank" rel="noopener noreferrer" className="text-[13px] text-white/55 transition-colors hover:text-white">
                  {doc.name}
                </a>
              ))}
              <button
                type="button"
                onClick={openCookieSettings}
                className="inline-flex items-center gap-1.5 text-[13px] text-white/55 transition-colors hover:text-white"
                aria-label="Open cookie settings"
              >
                <Cookie size={13} /> Cookie Settings
              </button>
            </div>
          </div>

          <p className="mt-6 max-w-5xl text-[12px] leading-relaxed text-white/35">
            <span className="font-medium text-white/55">Disclaimer. </span>
            {BRAND_NAME} is a software development company. We build and license trading
            technology to licensed operators; we are not a broker, exchange or financial
            institution and we do not provide financial, investment, tax or advisory
            services. Any platform in production is operated by our client under their own
            licence and their own regulatory obligations. Trading leveraged products carries
            a significant level of risk. Nothing on this site is an offer, solicitation or
            recommendation to trade.
          </p>

          <div className="mt-5 flex flex-col gap-2 text-[12px] text-white/40 md:flex-row md:items-center md:justify-between">
            <span>Software for trading businesses since 2010</span>
            <a href={`mailto:${BRAND_SUPPORT_EMAIL}`} className="inline-flex items-center gap-1.5 transition-colors hover:text-white/80">
              <Mail size={13} /> {BRAND_SUPPORT_EMAIL}
            </a>
          </div>
        </div>
      </div>
    </footer>
  )
}
