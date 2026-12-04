"use client";

import { cn } from "../lib/cn";
import { useBrand } from "./brand";

/**
 * AetherisMarkets artwork.
 *
 * INTERIM (no real Aetheris logo art yet): the default brand renders the name in
 * type instead of a wordmark image, and the mark renders as an "A" tile. The old
 * image files under /assets/brand were only renamed from the previous brand, so
 * they still show the wrong wordmark — until real artwork is supplied they are not
 * used. When the real files land (same names + dimensions), restore the <img>
 * wordmark/mark below. A white-label broker (BrandProvider) is unchanged: its own
 * logo image, or its name in type when it has none.
 */
const DEFAULT_BRAND_NAME = "Aetheris Markets";
/**
 * The glyph knocked out of the mark (alpha only), for surfaces that are already
 * the brand colour — an ember disc, a live-account card. Used as a CSS mask, so it
 * takes `currentColor` (brand-neutral shape, no wordmark).
 */
const GLYPH_SRC = "/assets/brand/aetherismarkets-glyph.png";
const GLYPH_RATIO = 836 / 659;

/**
 * Which surface the logo sits on. "auto" follows the theme and is right almost
 * everywhere; "dark" / "light" pin the ink for a surface that keeps its colour
 * whatever the theme does (a starfield panel, a printed statement, a QR card).
 */
export type LogoTone = "auto" | "dark" | "light";

/**
 * The wordmark. AetherisMarkets: the brand name in type (interim, until real art).
 * A white-label broker (BrandProvider): its logo image, or its name set in type when it has no logo.
 */
export function Logo({ className, height = 22, tone = "auto" }: { className?: string; height?: number; tone?: LogoTone }) {
  const brand = useBrand();
  if (brand) {
    if (brand.logo_url) {
      return (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={brand.logo_url} alt={brand.name} className={cn("inline-block w-auto max-w-[200px] shrink-0 object-contain object-left", className)} style={{ height }} />
      );
    }
    return (
      <span
        className={cn("inline-block max-w-[220px] shrink-0 truncate font-semibold leading-none tracking-[-0.02em] text-fg", className)}
        style={{ fontSize: Math.round(height * 0.82), lineHeight: `${height}px`, height }}
      >
        {brand.name}
      </span>
    );
  }
  const toneClass = tone === "dark" ? "text-white" : tone === "light" ? "text-[#0b0b0f]" : "text-fg";
  return (
    <span
      role="img"
      aria-label={DEFAULT_BRAND_NAME}
      className={cn("inline-flex shrink-0 items-center whitespace-nowrap font-semibold leading-none tracking-[-0.02em]", toneClass, className)}
      style={{ fontSize: Math.round(height * 0.82), lineHeight: `${height}px`, height }}
    >
      {DEFAULT_BRAND_NAME}
    </span>
  );
}

/**
 * The mark alone (icon rail, compact headers): AetherisMarkets's "A" tile (interim), a broker's logo,
 * or its initial on its colour. `variant="glyph"` draws the knocked-out glyph in `currentColor` for a
 * surface that is already carrying the brand colour.
 */
export function LogoMark({ className, size = 22, variant = "tile" }: { className?: string; size?: number; variant?: "tile" | "glyph" }) {
  const brand = useBrand();
  if (brand) {
    if (brand.logo_url) {
      return (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={brand.logo_url} alt={brand.name} className={cn("inline-block shrink-0 object-contain", className)} style={{ height: size, width: size }} />
      );
    }
    return (
      <span
        role="img"
        aria-label={brand.name}
        className={cn("inline-grid shrink-0 place-items-center rounded-[5px] bg-ember font-semibold leading-none text-white", className, "text-white")}
        style={{ height: size, width: size, fontSize: Math.round(size * 0.58) }}
      >
        {brand.name.trim().charAt(0).toUpperCase()}
      </span>
    );
  }
  if (variant === "glyph") {
    return (
      <span
        role="img"
        aria-label={DEFAULT_BRAND_NAME}
        className={cn("inline-block shrink-0 bg-current", className)}
        style={{
          height: size,
          width: Math.round(size * GLYPH_RATIO),
          WebkitMask: `url(${GLYPH_SRC}) center / contain no-repeat`,
          mask: `url(${GLYPH_SRC}) center / contain no-repeat`,
        }}
      />
    );
  }
  return (
    <span
      role="img"
      aria-label={DEFAULT_BRAND_NAME}
      className={cn("inline-grid shrink-0 place-items-center rounded-[5px] bg-ember font-semibold leading-none text-white", className)}
      style={{ height: size, width: size, fontSize: Math.round(size * 0.58) }}
    >
      A
    </span>
  );
}
