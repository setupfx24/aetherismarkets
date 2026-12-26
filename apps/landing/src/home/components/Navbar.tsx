'use client';

import { useEffect, useRef, useState, useLayoutEffect } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import Image from 'next/image';
import { usePathname } from 'next/navigation';
import { motion, useScroll, useMotionValueEvent, AnimatePresence } from 'framer-motion';
import { ArrowUpRight, Menu, X, ChevronDown, Download, ChevronRight } from 'lucide-react';
import { NAV_ITEMS, BRAND, SIGNUP_HREF, APK_HREF, CLIENT_LOGIN_HREF, type NavItem } from '../data';

const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? useLayoutEffect : useEffect;

/** Feature card shown beside a dropdown's links (the reference's mega-menu promo). */
const MENU_FEATURE: Record<string, { title: string; body: string; image: string; href: string; cta: string }> = {
  Platforms: {
    title: 'See the platform',
    body: 'Terminal, client area and back office — under your brand.',
    image: '/images/aetheris/terminal-desktop.webp',
    href: SIGNUP_HREF,
    cta: 'Book a demo',
  },
};

/**
 * Desktop dropdown nav item.
 * The panel is portalled to `document.body` so the navbar pill's rounded
 * clipping can never cut it off.
 */
function DesktopNavLink({ item, pathname }: { item: NavItem; pathname: string }) {
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const active = pathname === item.href || item.children?.some((c) => c.href === pathname);
  const feature = MENU_FEATURE[item.label];

  useEffect(() => setMounted(true), []);

  useIsomorphicLayoutEffect(() => {
    if (!open || !triggerRef.current) return;
    const measure = () => {
      const r = triggerRef.current!.getBoundingClientRect();
      setCoords({ top: r.bottom + 14, left: r.left + r.width / 2 });
    };
    measure();
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    return () => {
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (triggerRef.current?.contains(t) || panelRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const cancelClose = () => {
    if (closeTimer.current) { clearTimeout(closeTimer.current); closeTimer.current = null; }
  };
  const scheduleClose = () => {
    cancelClose();
    closeTimer.current = setTimeout(() => setOpen(false), 140);
  };

  const base =
    'relative inline-flex items-center gap-1 whitespace-nowrap rounded-[10px] px-3 py-2 font-body text-[15px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
  const tone = active ? 'text-white' : 'text-white/80 hover:text-white';

  if (!item.children) {
    if (item.external) {
      return (
        <a href={item.href} target="_blank" rel="noopener noreferrer" className={`${base} ${tone}`}>
          {item.label}
        </a>
      );
    }
    return (
      <Link href={item.href} className={`${base} ${tone}`}>
        {item.label}
        {active && <span aria-hidden className="absolute -bottom-0.5 left-1/2 size-1 -translate-x-1/2 rounded-full bg-primary shadow-[0_0_8px_#34b2b0]" />}
      </Link>
    );
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-expanded={open}
        aria-haspopup="menu"
        onMouseEnter={() => { cancelClose(); setOpen(true); }}
        onMouseLeave={scheduleClose}
        onFocus={() => { cancelClose(); setOpen(true); }}
        onClick={() => setOpen((v) => !v)}
        suppressHydrationWarning
        className={`${base} ${tone}`}
      >
        {item.label}
        <ChevronDown className={`size-3.5 opacity-70 transition-transform ${open ? 'rotate-180' : ''}`} />
        {active && <span aria-hidden className="absolute -bottom-0.5 left-1/2 size-1 -translate-x-1/2 rounded-full bg-primary shadow-[0_0_8px_#34b2b0]" />}
      </button>

      {mounted &&
        createPortal(
          <AnimatePresence>
            {open && (
              <motion.div
                ref={panelRef}
                role="menu"
                onMouseEnter={cancelClose}
                onMouseLeave={scheduleClose}
                initial={{ opacity: 0, y: -8, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -8, scale: 0.98 }}
                transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                className="brand-home mk fixed z-[200] flex gap-2 rounded-[22px] p-2"
                style={{
                  top: coords.top,
                  left: coords.left,
                  x: '-50%',
                  background: 'linear-gradient(180deg, rgba(34,34,34,0.92) 0%, rgba(16,16,16,0.96) 100%)',
                  backdropFilter: 'blur(20px) saturate(140%)',
                  WebkitBackdropFilter: 'blur(20px) saturate(140%)',
                  boxShadow: 'inset 0 0 0 1px rgba(255,255,255,0.08), inset 0 1px 0 rgba(255,255,255,0.1), 0 30px 70px -10px rgba(0,0,0,0.9)',
                }}
              >
                <div className="flex min-w-[230px] flex-col py-1">
                  <span className="px-3.5 pb-1.5 pt-2 text-[11px] font-medium uppercase tracking-[0.12em] text-white/35">
                    {item.label}
                  </span>
                  {item.children!.map((c) => {
                    const isActive = pathname === c.href;
                    return (
                      <Link
                        key={c.href}
                        href={c.href}
                        role="menuitem"
                        onClick={() => setOpen(false)}
                        className={`group flex items-center justify-between gap-6 rounded-xl px-3.5 py-2.5 font-body text-[15px] font-medium transition-colors ${
                          isActive ? 'bg-white/[0.06] text-primary' : 'text-white/85 hover:bg-white/[0.06] hover:text-white'
                        }`}
                      >
                        {c.label}
                        <ChevronRight className="size-4 -translate-x-1 text-primary opacity-0 transition-all group-hover:translate-x-0 group-hover:opacity-100" />
                      </Link>
                    );
                  })}
                </div>
                {feature && (
                  <Link
                    href={feature.href}
                    onClick={() => setOpen(false)}
                    className="group relative flex w-[280px] flex-col justify-between overflow-hidden rounded-2xl p-5"
                    style={{ background: 'radial-gradient(120% 90% at 80% 100%, rgba(32,201,192,0.35) 0%, rgba(32,201,192,0) 60%), #0b0b0b', boxShadow: 'inset 0 0 0 1px rgba(255,255,255,0.08)' }}
                  >
                    <div className="relative z-10">
                      <div className="text-[22px] font-medium leading-[1.1] tracking-[-0.02em] text-white">{feature.title}</div>
                      <p className="mt-2 max-w-[22ch] text-[13px] leading-snug text-white/60">{feature.body}</p>
                    </div>
                    <div className="relative mt-5 h-[120px]">
                      <div className="absolute -right-10 top-0 w-[300px] origin-top-left rotate-[-8deg] overflow-hidden rounded-xl shadow-[0_20px_40px_rgba(0,0,0,0.8)] ring-1 ring-white/10 transition-transform duration-500 group-hover:rotate-[-5deg] group-hover:scale-[1.03]">
                        <Image src={feature.image} alt="" aria-hidden width={600} height={360} className="h-auto w-full" />
                      </div>
                    </div>
                    <span className="relative z-10 mt-3 inline-flex items-center gap-1 text-[14px] font-medium text-primary">
                      {feature.cta} <ChevronRight className="size-4" />
                    </span>
                  </Link>
                )}
              </motion.div>
            )}
          </AnimatePresence>,
          document.body,
        )}
    </>
  );
}

function MobileNavRow({ item, onSelect }: { item: NavItem; onSelect: () => void }) {
  const [open, setOpen] = useState(false);
  const rowClass = 'flex w-full items-center justify-between py-4 text-[26px] font-medium tracking-[-0.03em] text-white';

  if (!item.children) {
    if (item.external) {
      return (
        <a href={item.href} target="_blank" rel="noopener noreferrer" onClick={onSelect} className={rowClass}>
          {item.label}
          <ArrowUpRight className="size-5 text-white/40" />
        </a>
      );
    }
    return (
      <Link href={item.href} onClick={onSelect} className={rowClass}>
        {item.label}
      </Link>
    );
  }

  return (
    <div className="w-full">
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className={rowClass}>
        {item.label}
        <ChevronDown className={`size-5 text-white/50 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
            className="overflow-hidden"
          >
            <div className="flex flex-col gap-1 pb-3">
              {item.children.map((c) => (
                <Link
                  key={c.href}
                  href={c.href}
                  onClick={onSelect}
                  className="flex items-center justify-between rounded-xl px-1 py-2.5 text-[17px] text-white/70 transition-colors hover:text-primary"
                >
                  {c.label}
                  <ChevronRight className="size-4 text-white/30" />
                </Link>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function Logo() {
  return BRAND.logoLight ? (
    <img src={BRAND.logoLight} alt={BRAND.name} className="h-[22px] w-auto object-contain sm:h-6" />
  ) : (
    <span className="whitespace-nowrap font-display text-xl font-semibold tracking-tight text-white">{BRAND.name}</span>
  );
}

export function Navbar() {
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);
  const { scrollY } = useScroll();
  const pathname = usePathname() ?? '/';

  useMotionValueEvent(scrollY, 'change', (v) => setScrolled(v > 24));

  useEffect(() => {
    document.documentElement.style.overflow = open ? 'hidden' : '';
    return () => { document.documentElement.style.overflow = ''; };
  }, [open]);

  return (
    <>
      <motion.header
        data-scrolled={scrolled}
        className="fixed inset-x-0 top-0 z-50"
        initial={{ y: -24, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
      >
        {/* A soft black fade behind the bar once the page moves, so copy
            scrolling underneath never fights the navigation. */}
        <div
          aria-hidden
          className={`pointer-events-none absolute inset-x-0 top-0 h-28 transition-opacity duration-300 ${scrolled ? 'opacity-100' : 'opacity-0'}`}
          style={{ background: 'linear-gradient(180deg, rgba(0,0,0,0.92) 0%, rgba(0,0,0,0.6) 55%, rgba(0,0,0,0) 100%)' }}
        />
        <nav aria-label="Primary" className="relative" suppressHydrationWarning>
          <div className="mx-auto flex h-[76px] w-full max-w-[1320px] items-center gap-6 px-4 sm:px-6">
            <Link href="/" className="flex shrink-0 items-center" aria-label={`${BRAND.name} home`}>
              <Logo />
            </Link>

            {/* Floating centred pill, as the reference. */}
            <div className="hidden flex-1 justify-center lg:flex">
              <div
                className="flex items-center gap-0.5 rounded-2xl px-2 py-1.5"
                style={{
                  background: 'rgba(30,30,30,0.78)',
                  backdropFilter: 'blur(18px) saturate(140%)',
                  WebkitBackdropFilter: 'blur(18px) saturate(140%)',
                  boxShadow: 'inset 0 0 0 1px rgba(255,255,255,0.07), inset 0 1px 0 rgba(255,255,255,0.08), 0 10px 30px -10px rgba(0,0,0,0.8)',
                }}
              >
                {NAV_ITEMS.map((item) => (
                  <DesktopNavLink key={item.label} item={item} pathname={pathname} />
                ))}
              </div>
            </div>

            <div className="ml-auto hidden shrink-0 items-center gap-2 lg:flex">
              <a
                href={APK_HREF}
                download
                aria-label="Download App"
                title="Download App"
                className="inline-flex size-10 items-center justify-center rounded-xl bg-white/10 text-white/85 transition-colors hover:bg-white/15 hover:text-white xl:w-auto xl:gap-1.5 xl:px-3.5"
              >
                <Download className="size-4" />
                <span className="hidden text-[14px] font-medium xl:inline">Download App</span>
              </a>
              <Link
                href={CLIENT_LOGIN_HREF}
                className="inline-flex h-10 items-center rounded-xl bg-white/10 px-4 text-[14px] font-medium text-white transition-colors hover:bg-white/15"
              >
                Client Login
              </Link>
              <Link href={SIGNUP_HREF} className="mk-btn mk-btn--primary h-10 !rounded-xl !px-4 !py-0 !text-[14px]">
                Book a Demo
              </Link>
            </div>

            <div className="ml-auto flex items-center gap-2 lg:hidden">
              <Link href={SIGNUP_HREF} className="mk-btn mk-btn--primary h-9 !rounded-xl !px-3.5 !py-0 !text-[13px]">
                Book a Demo
              </Link>
              <button
                type="button"
                aria-label="Open menu"
                aria-expanded={open}
                className="flex size-9 items-center justify-center rounded-xl bg-white/10 text-white transition-colors hover:bg-white/15"
                onClick={() => setOpen(true)}
              >
                <Menu className="size-4" />
              </button>
            </div>
          </div>
        </nav>
      </motion.header>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="mk brand-home fixed inset-0 z-[60] overflow-y-auto bg-black lg:hidden"
          >
            <div aria-hidden className="ae-spot" style={{ top: '-30%', width: '120vw', height: '60vh', opacity: 0.35 }} />
            <div className="relative flex h-[76px] items-center justify-between px-4 sm:px-6">
              <Link href="/" onClick={() => setOpen(false)} aria-label={`${BRAND.name} home`}><Logo /></Link>
              <button
                type="button"
                aria-label="Close menu"
                className="flex size-9 items-center justify-center rounded-xl bg-white/10 text-white transition-colors hover:bg-white/15"
                onClick={() => setOpen(false)}
              >
                <X className="size-4" />
              </button>
            </div>
            <div className="relative flex flex-col px-6 pb-10 pt-4">
              <div className="divide-y divide-white/10">
                {NAV_ITEMS.map((item, i) => (
                  <motion.div
                    key={item.label}
                    initial={{ opacity: 0, y: 12 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: 0.04 * i, duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
                  >
                    <MobileNavRow item={item} onSelect={() => setOpen(false)} />
                  </motion.div>
                ))}
              </div>
              <div className="mt-8 grid grid-cols-2 gap-2">
                <a href={APK_HREF} download onClick={() => setOpen(false)} className="mk-btn mk-btn--ghost mk-btn--lg">
                  <Download className="size-4" /> Download App
                </a>
                <Link href={CLIENT_LOGIN_HREF} onClick={() => setOpen(false)} className="mk-btn mk-btn--ghost mk-btn--lg">
                  Client Login
                </Link>
                <Link href={SIGNUP_HREF} onClick={() => setOpen(false)} className="mk-btn mk-btn--primary mk-btn--lg col-span-2">
                  Book a Demo <ArrowUpRight className="size-4" />
                </Link>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
