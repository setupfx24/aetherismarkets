"use client";

import { cn } from "../lib/cn";
import { useBrand } from "./brand";

/**
 * AetherisMarkets artwork.
 *
 * The wordmark is full colour (the red mark plus ink-set type), so — unlike the
 * monochrome logo it replaces — it cannot be re-tinted through a CSS mask. It
 * ships in two inks and the theme picks one: `on-light` carries black type for
 * light surfaces, `on-dark` white type for dark ones. Both files are the same
 * artwork at the same 1947 x 361, so the box never changes size between them.
 *
 * The mark is a self-contained red tile and reads on either surface, so it is a
 * single file. `aetherismarkets-mark.png` keeps the square icon safe-area padding
 * that favicons and launcher icons want; `-tile` is the same mark trimmed to its
 * own edges, which is what the UI wants when it sits beside type.
 */
const WORDMARK_ON_LIGHT = "/assets/brand/aetherismarkets-logo-on-light.png";
const WORDMARK_ON_DARK = "/assets/brand/aetherismarkets-logo-on-dark.png";
/** Intrinsic size of both wordmark files — width is always derived from it, so the logo is never stretched. */
const WORDMARK_RATIO = 1947 / 361;
const MARK_SRC = "/assets/brand/aetherismarkets-mark-tile.png";
const MARK_RATIO = 1048 / 940;
/**
 * The glyph knocked out of the mark (alpha only), for surfaces that are already
 * the brand colour — an ember disc, a live-account card — where the full red tile
 * would sit on red. Used as a CSS mask, so it still takes `currentColor`.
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
 * The wordmark. AetherisMarkets: the mark + wordmark artwork, in the ink the surface calls for.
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
  const width = Math.round(height * WORDMARK_RATIO);
  const img = "absolute inset-0 block h-full w-full object-contain object-left";
  return (
    <span role="img" aria-label="AetherisMarkets" className={cn("relative inline-block shrink-0 align-middle", className)} style={{ height, width }}>
      {/* eslint-disable @next/next/no-img-element */}
      {tone !== "dark" && <img src={WORDMARK_ON_LIGHT} alt="" className={cn(img, tone === "auto" && "dark:hidden")} />}
      {tone !== "light" && <img src={WORDMARK_ON_DARK} alt="" className={cn(img, tone === "auto" && "hidden dark:block")} />}
      {/* eslint-enable @next/next/no-img-element */}
    </span>
  );
}

/**
 * The mark alone (icon rail, compact headers): AetherisMarkets's tile, a broker's logo, or its initial on its colour.
 * `variant="glyph"` draws the knocked-out glyph in `currentColor` instead of the red tile — for a surface that is
 * already carrying the brand colour.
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
        aria-label="AetherisMarkets"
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
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={MARK_SRC}
      alt=""
      role="img"
      aria-label="AetherisMarkets"
      className={cn("inline-block shrink-0 object-contain", className)}
      style={{ height: size, width: Math.round(size * MARK_RATIO) }}
    />
  );
}
