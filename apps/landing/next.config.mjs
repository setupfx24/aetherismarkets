/** @type {import('next').NextConfig} */

/**
 * Marketing site config, carried over from the trader app it was split out of.
 *
 * What is kept: the react-router-dom alias, the build id, the image hosts and the ESLint skip.
 * What is dropped: `transpilePackages: ['three']`, the standalone output switch and the trader's
 * route-level cache TTLs — none of them have anything to act on in a static marketing build.
 */
const isDev = process.env.NODE_ENV !== 'production';

const nextConfig = {
  // Next writes AGENTS.md / CLAUDE.md into the app root unless this is off. The other apps in the
  // monorepo all disable it, so the generated files stay out of the tree here too.
  agentRules: false,
  reactStrictMode: process.env.NODE_ENV === 'production',
  compiler: {
    removeConsole: isDev ? false : { exclude: ['error', 'warn'] },
  },
  eslint: {
    // The monorepo has no ESLint task; typecheck is the gate here.
    ignoreDuringBuilds: true,
  },
  // Several landing components were written against react-router-dom before the move to Next.
  // `src/landing/router-shim.tsx` re-exports Link, useNavigate and friends on top of next/link and
  // next/navigation, so those components compile untouched. Webpack and Turbopack need telling
  // separately — Turbopack does not read the webpack hook.
  webpack: (config) => {
    config.resolve.alias = {
      ...(config.resolve.alias || {}),
      'react-router-dom': new URL('./src/landing/router-shim.tsx', import.meta.url).pathname,
    };
    return config;
  },
  turbopack: {
    resolveAlias: {
      'react-router-dom': './src/landing/router-shim.tsx',
    },
  },
  /** Set NEXT_PUBLIC_APP_VERSION at build so each deploy gets fresh `_next/static` hashes. */
  generateBuildId: async () => {
    const v = process.env.NEXT_PUBLIC_APP_VERSION?.trim();
    if (v) return v.replace(/[^a-zA-Z0-9._-]/g, '-').slice(0, 48) || 'release';
    return 'development';
  },
  // Old links and bookmarks from the previous platform: sign-in and sign-up live in the Client Area.
  async redirects() {
    return [
      { source: '/auth/login', destination: 'https://app.aetherismarkets.com/login', permanent: false },
      { source: '/auth/register', destination: 'https://app.aetherismarkets.com/register', permanent: false },
      { source: '/company/why-bullza', destination: '/company/why-aetheris', permanent: true },
    ];
  },
  images: {
    remotePatterns: [
      { protocol: 'http', hostname: 'localhost' },
      // Own domain only — a wildcard would turn /_next/image into an open fetch proxy.
      { protocol: 'https', hostname: 'aetherismarkets.com' },
      { protocol: 'https', hostname: '**.aetherismarkets.com' },
    ],
  },
};

export default nextConfig;
