'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { cn } from '@/lib/utils';
import { adminApi } from '@/lib/api';
import {
  LayoutDashboard, Users, CandlestickChart, Wallet, Landmark,
  Settings, Sliders, BarChart3, Gift, Image, HeadphonesIcon,
  UserCog, ChevronDown, ChevronRight, Network, Share2,
  DollarSign, Percent, ArrowLeftRight, PanelLeftClose, PanelLeft,
  Receipt, Layers, ShieldCheck, ScrollText, BookOpen, X, Trash2,
  Building2, Palette,
} from 'lucide-react';

interface NavItem {
  label: string;
  href?: string;
  icon: any;
  badge?: number;
  perm?: string;
  children?: { label: string; href: string; perm?: string }[];
}

interface NavSection {
  heading: string;
  items: NavItem[];
}

// Grouped navigation — the admin console grew into 23 flat rows which
// made it hard to scan ("which section is this item in?"). Items are now
// organised by what the operator is doing: watching the business
// (Overview), looking after users, running trading ops, moving money,
// handling the partner / IB programme, configuring the platform, or
// doing privileged system work.
//
// The ORDER inside each section matters too — most-used first, admin-
// only / rarely-touched last. The whole list is identical to the old
// flat NAV_ITEMS; only the ordering + the headings are new.
const NAV_SECTIONS: NavSection[] = [
  {
    heading: 'Overview',
    items: [
      { label: 'Dashboard', href: '/dashboard', icon: LayoutDashboard },
      { label: 'Analytics', href: '/analytics', icon: BarChart3, perm: 'analytics.view' },
    ],
  },
  {
    heading: 'Users & Compliance',
    items: [
      { label: 'Users', href: '/users', icon: Users, perm: 'users.view' },
      { label: 'Deleted Users', href: '/users/deleted', icon: Trash2, perm: 'users.view' },
      { label: 'Identity verification', href: '/kyc', icon: ShieldCheck, perm: 'kyc.view' },
      { label: 'Support', href: '/support', icon: HeadphonesIcon, perm: 'tickets.view' },
    ],
  },
  {
    heading: 'Trading',
    items: [
      { label: 'Trades', href: '/trades', icon: CandlestickChart, perm: 'trades.view' },
      { label: 'Book Management', href: '/book', icon: BookOpen, perm: '_platform:trades.view' },
    ],
  },
  {
    heading: 'Money',
    items: [
      { label: 'Deposits', href: '/deposits', icon: Wallet, perm: 'deposits.view' },
      { label: 'Transactions', href: '/transactions', icon: Receipt, perm: 'deposits.view' },
      { label: 'Banks', href: '/banks', icon: Landmark, perm: 'banks.view' },
      { label: 'Bonus', href: '/bonus', icon: Gift, perm: 'bonus.view' },
    ],
  },
  {
    heading: 'Partners',
    items: [
      {
        // Children reorder — grouped by business line, labels self-describe
        // the workflow instead of the data table name:
        //   Dashboard
        //   ┌ IB line (two tiers + the knobs that pay them)
        //   │   Introducing Brokers         IB applications / payouts / tree
        //   │   Master IBs                  premium IB applications + roster
        //   │   Commission Plans            per-lot / MLM levels / CPA knobs
        //   └ Copy-trading line
        //       Copy Trading Masters        read-only directory + drill-down
        //       Approvals & Actions         pending approvals, edit/delete,
        //                                   PAMM distribute (was standalone
        //                                   top-level "Social" — nested here
        //                                   so the ops surface sits with the
        //                                   directory it manages).
        label: 'Business', icon: Network, perm: 'ib.view',
        children: [
          { label: 'Overview', href: '/business' },
          { label: 'Introducing Brokers', href: '/business/ib' },
          { label: 'Master IBs', href: '/business/master-ib' },
          { label: 'Commission Plans', href: '/business/mlm' },
          { label: 'IB Logic (docs)', href: '/business/docs' },
          // Approvals / reject actions now live inline on these two pages
          // for pending rows — no separate "Approvals & Actions" entry.
          { label: 'Copy Traders', href: '/business/masters?type=signal_provider' },
          { label: 'PAMM Masters', href: '/business/masters?type=pamm' },
        ],
      },
      { label: 'Brokers', href: '/brokers', icon: Building2, perm: 'sub_brokers.view' },
    ],
  },
  {
    heading: 'Configuration',
    items: [
      { label: 'Account types', href: '/account-types', icon: Layers, perm: 'config.view' },
      {
        label: 'Config', icon: Sliders, perm: 'config.view',
        children: [
          { label: 'Overview', href: '/config' },
          { label: 'Charges', href: '/config/charges' },
          { label: 'Spreads', href: '/config/spreads' },
          { label: 'Swaps', href: '/config/swaps' },
        ],
      },
      { label: 'Branding', href: '/branding', icon: Palette, perm: '_broker' },
      { label: 'Banners', href: '/banners', icon: Image, perm: 'banners.view' },
    ],
  },
  {
    heading: 'System',
    items: [
      { label: 'Employees', href: '/employees', icon: UserCog, perm: '_super_admin' },
      { label: 'Settings', href: '/settings', icon: Settings, perm: '_super_admin' },
      { label: 'Audit logs', href: '/audit-logs', icon: ScrollText, perm: 'audit_logs.view' },
      { label: 'Admin audit logs', href: '/admin-audit-logs', icon: ScrollText, perm: 'audit_logs.view' },
    ],
  },
];

export default function AdminSidebar({
  mobileOpen = false,
  onClose,
}: {
  mobileOpen?: boolean;
  onClose?: () => void;
} = {}) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [collapsed, setCollapsed] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const [expandedGroups, setExpandedGroups] = useState<string[]>(['Config', 'Business']);
  const [permissions, setPermissions] = useState<string[]>(['*']);
  const [employeeRole, setEmployeeRole] = useState<string>('super_admin');
  // White-label broker logins show THEIR brand in the sidebar header.
  const [brandName, setBrandName] = useState<string>('');
  const [brandLogo, setBrandLogo] = useState<string | null>(null);

  // Track viewport so the desktop "collapse" state never hides labels in the
  // mobile drawer (the drawer is always full-width on phones).
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 767px)');
    const update = () => setIsMobile(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);

  // Close the mobile drawer whenever the route changes.
  useEffect(() => {
    onClose?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  // On phones the drawer is always expanded; collapse is a desktop-only affordance.
  const showLabels = !collapsed || isMobile;

  useEffect(() => {
    (async () => {
      try {
        const me = await adminApi.get<{ permissions: string[]; employee_role: string; brand_name?: string | null; logo_url?: string | null; role?: string }>('/auth/me');
        setPermissions(me.permissions || []);
        setEmployeeRole(me.employee_role || '');
        if (me.role === 'broker') {
          const bn = (me.brand_name || '').trim() || 'Broker Panel';
          setBrandName(bn);
          setBrandLogo(me.logo_url || null);
          // Tab identity follows the tenant everywhere in the panel.
          document.title = `${bn} Admin`;
          if (me.logo_url) {
            const icon = document.querySelector('link[rel="icon"]') as HTMLLinkElement | null;
            if (icon) icon.href = me.logo_url;
            const link = document.createElement('link');
            link.rel = 'icon';
            link.href = me.logo_url;
            link.setAttribute('data-wl-icon', '1');
            document.head.appendChild(link);
          }
        }
      } catch {}
    })();
  }, []);

  const hasAccess = (perm?: string) => {
    if (!perm) return true;
    // '_broker' marks broker-only surfaces (own Branding page) — checked
    // before the '*' wildcard so a super admin doesn't see them.
    if (perm === '_broker') return employeeRole === 'broker';
    // '_platform:<perm>' — platform-only surfaces brokers never see,
    // even when they hold the underlying permission (Book Management).
    if (perm.startsWith('_platform:')) {
      if (employeeRole === 'broker') return false;
      const base = perm.slice('_platform:'.length);
      return permissions.includes('*') || permissions.includes(base);
    }
    if (permissions.includes('*')) return true;
    if (perm === '_super_admin') return employeeRole === 'super_admin';
    return permissions.includes(perm);
  };

  const toggleGroup = (label: string) => {
    setExpandedGroups((prev) =>
      prev.includes(label) ? prev.filter((g) => g !== label) : [...prev, label]
    );
  };

  // Compare the full link (path + query) so sibling children that share a
  // pathname but differ by ?type=… don't both light up at once.
  const isActive = (href?: string) => {
    if (!href) return false;
    const [hPath, hQuery = ''] = href.split('?');
    if (pathname !== hPath) return false;
    if (!hQuery) return !(searchParams?.toString());
    const want = new URLSearchParams(hQuery);
    for (const [k, v] of want.entries()) {
      if (searchParams?.get(k) !== v) return false;
    }
    return true;
  };

  // For each section, drop items the viewer can't access; then drop any
  // section that ends up empty. Keeps a broker-only sidebar from showing
  // an empty "System" heading, and keeps the Partners section hidden for
  // a role with no partner permissions.
  const visibleSections = NAV_SECTIONS
    .map((s) => ({ ...s, items: s.items.filter((i) => hasAccess(i.perm)) }))
    .filter((s) => s.items.length > 0);

  return (
    <div className={cn(
      'flex flex-col h-full glass-card border-r border-border-primary/50 transition-all duration-300',
      // Mobile: off-canvas drawer, fixed and slides in/out.
      'fixed inset-y-0 left-0 z-50 w-60 max-w-[82vw] -translate-x-full',
      mobileOpen && 'translate-x-0 shadow-2xl',
      // Desktop (md+): in-flow flex child, collapsible.
      'md:static md:z-auto md:translate-x-0 md:max-w-none md:shadow-none',
      collapsed ? 'md:w-14' : 'md:w-60',
    )}>
      {/* Header */}
      <div className="flex items-center h-14 px-3 border-b border-border-primary/40">
        {brandName ? (
          showLabels ? (
            <Link href="/" className="flex items-center min-w-0 gap-2">
              {brandLogo ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={brandLogo} alt={brandName} className="h-7 w-auto max-w-[150px] object-contain shrink-0" />
              ) : (
                <span className="font-bold tracking-tight text-base text-text-primary truncate">{brandName}</span>
              )}
            </Link>
          ) : brandLogo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={brandLogo} alt={brandName} className="w-7 h-7 object-contain rounded-md mx-auto" />
          ) : (
            <span className="font-bold text-base text-text-primary mx-auto select-none">
              {brandName.slice(0, 2).toUpperCase()}
            </span>
          )
        ) : !showLabels ? (
          <img src="/logo.png" alt="SwissCresta" className="w-7 h-7 object-contain mx-auto" />
        ) : (
          <Link href="/" className="flex items-center min-w-0">
            <img src="/swisscresta-logo.png" alt="SwissCresta" className="h-7 w-auto object-contain shrink-0" />
          </Link>
        )}
        {/* Desktop collapse toggle */}
        <button
          onClick={() => setCollapsed(!collapsed)}
          className={cn('hidden md:block p-1.5 text-text-tertiary hover:text-accent transition-fast rounded-md hover:bg-accent/10', !collapsed && 'ml-auto')}
        >
          {collapsed ? <PanelLeft size={16} /> : <PanelLeftClose size={16} />}
        </button>
        {/* Mobile close button */}
        <button
          onClick={() => onClose?.()}
          className="md:hidden ml-auto p-1.5 text-text-tertiary hover:text-accent transition-fast rounded-md hover:bg-accent/10"
          aria-label="Close menu"
        >
          <X size={18} />
        </button>
      </div>

      {/* Nav */}
      <nav className="flex-1 overflow-y-auto py-2">
        {visibleSections.map((section, sIdx) => {
          // The item renderer is identical to the pre-grouping render — just
          // wrapped per section with a heading on top (collapsed sidebar
          // skips the heading and inserts a small divider rule instead so
          // the icons still read as groups).
          const items = section.items.map((item) => {
            if (item.children) {
            const isExpanded = expandedGroups.includes(item.label);
            // Strip any ?query from children when checking "is my parent active"
            // so a ?type=… child still highlights its Business parent.
            const hasActiveChild = item.children.some((c) => pathname?.startsWith(c.href.split('?')[0]));
            return (
              <div key={item.label}>
                <button
                  onClick={() => toggleGroup(item.label)}
                  className={cn(
                    'w-full flex items-center gap-2 px-3 py-2 text-xs font-medium transition-fast rounded-md mx-1',
                    hasActiveChild ? 'text-accent bg-accent/8' : 'text-text-secondary hover:text-text-primary hover:bg-bg-hover',
                  )}
                >
                  <item.icon size={16} />
                  {showLabels && (
                    <>
                      <span className="flex-1 text-left">{item.label}</span>
                      {isExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                    </>
                  )}
                </button>
                {isExpanded && showLabels && (
                  <div className="ml-4 border-l border-border-primary">
                    {item.children.filter(c => hasAccess(c.perm)).map((child) => (
                      <Link
                        key={child.href}
                        href={child.href}
                        className={cn(
                          'block pl-4 pr-3 py-1.5 text-xs transition-fast',
                          isActive(child.href)
                            ? 'text-accent border-l-2 border-accent -ml-px font-semibold'
                            : 'text-text-tertiary hover:text-text-primary hover:text-accent/80',
                        )}
                      >
                        {child.label}
                      </Link>
                    ))}
                  </div>
                )}
              </div>
            );
          }

            return (
              <Link
                key={item.label}
                href={item.href!}
                className={cn(
                  'flex items-center gap-2 px-3 py-2 text-xs font-medium transition-fast relative rounded-md mx-1',
                  isActive(item.href)
                    ? 'nav-active'
                    : 'text-text-secondary hover:text-text-primary hover:bg-bg-hover',
                )}
              >
                <item.icon size={16} />
                {showLabels && (
                  <>
                    <span>{item.label}</span>
                    {item.badge && item.badge > 0 && (
                      <span className="ml-auto px-1.5 py-0.5 text-xxs bg-sell/20 text-sell rounded-sm tabular-nums">
                        {item.badge}
                      </span>
                    )}
                  </>
                )}
              </Link>
            );
          });

          return (
            <div key={section.heading} className={sIdx > 0 ? 'mt-3' : ''}>
              {showLabels ? (
                <div className="px-4 pt-1 pb-1 text-[10px] font-semibold uppercase tracking-[0.08em] text-text-tertiary/80">
                  {section.heading}
                </div>
              ) : (
                // Collapsed: thin divider keeps the visual grouping without eating space.
                sIdx > 0 && <div className="mx-2 my-1 h-px bg-border-primary/60" aria-hidden />
              )}
              {items}
            </div>
          );
        })}
      </nav>
    </div>
  );
}
