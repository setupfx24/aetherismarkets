#!/usr/bin/env node
// Builds every Aetheris Markets logo file from the two source sprites in brand/:
//   brand/DARK AND BRIGHT FULL.png   wordmark: top half = black on white (light theme), bottom half = white on black (dark theme)
//   brand/DARK N WHITE SYMBOL.png    symbol:   left half = black on white (light theme), right half = white on black (dark theme)
// Each half is cropped, turned into a transparent ink mask (background removed), trimmed to the artwork and filled
// with the ink its theme wants. Re-run after replacing the sprites:  node scripts/brand-assets.mjs
import sharp from "sharp";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SRC_WORDMARK = join(ROOT, "brand/DARK AND BRIGHT FULL.png");
const SRC_SYMBOL = join(ROOT, "brand/DARK N WHITE SYMBOL.png");

const INK_LIGHT = [0x2b, 0x2d, 0x42]; // slate ink for light surfaces
const INK_DARK = [0xff, 0xff, 0xff]; // white ink for dark surfaces
const VANTA = { r: 0, g: 0, b: 0, alpha: 1 };

/** Crop a region and return a trimmed RGBA buffer: alpha = ink coverage, colour = `ink`. */
async function inkMask(file, region, inkIsDark, ink) {
  const { data, info } = await sharp(file).extract(region).greyscale().raw().toBuffer({ resolveWithObject: true });
  const { width: w, height: h } = info;
  const alpha = Buffer.alloc(w * h);
  // Levels: anything within 40 of the background is background, within 40 of the ink is solid ink (kills JPEG noise).
  for (let i = 0; i < w * h; i++) {
    const cover = inkIsDark ? 255 - data[i] : data[i];
    alpha[i] = Math.max(0, Math.min(255, Math.round(((cover - 40) * 255) / 175)));
  }
  // The sprite halves can carry a hairline of the other half at the seam: ignore a 6px frame.
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 6; y < h - 6; y++)
    for (let x = 6; x < w - 6; x++)
      if (alpha[y * w + x] > 24) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  const tw = x1 - x0 + 1, th = y1 - y0 + 1;
  const out = Buffer.alloc(tw * th * 4);
  for (let y = 0; y < th; y++)
    for (let x = 0; x < tw; x++) {
      const o = (y * tw + x) * 4;
      out[o] = ink[0];
      out[o + 1] = ink[1];
      out[o + 2] = ink[2];
      out[o + 3] = alpha[(y + y0) * w + (x + x0)];
    }
  return { buf: out, w: tw, h: th };
}

const png = (m) => sharp(m.buf, { raw: { width: m.w, height: m.h, channels: 4 } }).png();

/** Place `m` centred on a transparent (or `bg`) canvas of w x h. */
async function onCanvas(m, w, h, bg = { r: 0, g: 0, b: 0, alpha: 0 }) {
  const scale = Math.min(w / m.w, h / m.h);
  const iw = Math.max(1, Math.round(m.w * scale)), ih = Math.max(1, Math.round(m.h * scale));
  const inner = await png(m).resize(iw, ih).toBuffer();
  return sharp({ create: { width: w, height: h, channels: 4, background: bg } })
    .composite([{ input: inner, left: Math.round((w - iw) / 2), top: Math.round((h - ih) / 2) }])
    .png();
}

/** The symbol in white on a vantablack squircle, `size` square, symbol at `inset` of the box. */
async function tile(sym, size, inset = 0.62, radius = 0.22) {
  const r = Math.round(size * radius);
  const squircle = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><rect width="${size}" height="${size}" rx="${r}" ry="${r}" fill="#000"/></svg>`);
  const box = Math.round(size * inset);
  const inner = await (await onCanvas(sym, box, box)).toBuffer();
  return sharp(squircle).composite([{ input: inner, left: Math.round((size - box) / 2), top: Math.round((size - box) / 2) }]).png();
}

async function write(pipeline, ...rel) {
  for (const r of rel) {
    const f = join(ROOT, r);
    mkdirSync(dirname(f), { recursive: true });
    await pipeline.clone().toFile(f);
    console.log("  wrote", r);
  }
}

const meta = await sharp(SRC_WORDMARK).metadata();
const W = meta.width, H = meta.height, half = Math.floor(H / 2);
const wordLight = await inkMask(SRC_WORDMARK, { left: 0, top: 0, width: W, height: half }, true, INK_LIGHT);
const wordDark = await inkMask(SRC_WORDMARK, { left: 0, top: half, width: W, height: H - half }, false, INK_DARK);

const smeta = await sharp(SRC_SYMBOL).metadata();
const SW = smeta.width, SH = smeta.height, shalf = Math.floor(SW / 2);
const symLight = await inkMask(SRC_SYMBOL, { left: 0, top: 0, width: shalf, height: SH }, true, INK_LIGHT);
const symDark = await inkMask(SRC_SYMBOL, { left: shalf, top: 0, width: SW - shalf, height: SH }, false, INK_DARK);

// Both wordmark inks on one identical box so the logo never changes size with the theme.
const LW = 1600, LH = Math.round((LW * Math.max(wordLight.h / wordLight.w, wordDark.h / wordDark.w)));
await write(await onCanvas(wordLight, LW, LH), "assets/brand/aetheris-logo-on-light.png", "apps/landing/public/images/logo1.png");
await write(await onCanvas(wordDark, LW, LH), "assets/brand/aetheris-logo-on-dark.png", "apps/landing/public/images/logo.png");
console.log(`  wordmark box ${LW}x${LH}`);

// Symbol, trimmed, in both inks (for UI beside type) and as a white alpha glyph (CSS mask).
const GW = 800, GH = Math.round((GW * symDark.h) / symDark.w);
await write(await onCanvas(symLight, GW, GH), "assets/brand/aetheris-symbol-on-light.png");
await write(await onCanvas(symDark, GW, GH), "assets/brand/aetheris-symbol-on-dark.png", "assets/brand/aetheris-glyph.png");
await write(await onCanvas(symDark, 128, Math.round((128 * GH) / GW)), "assets/brand/aetheris-glyph-128.png");
console.log(`  symbol box ${GW}x${GH}`);

// App icon tile (vantablack squircle + white symbol): favicons, launcher icons, QR centre.
await write(await tile(symDark, 1080), "assets/brand/aetheris-mark.png", "apps/landing/src/app/icon.png");
await write(await tile(symDark, 1024, 0.62, 0.22), "assets/brand/aetheris-mark-tile.png");
for (const s of [32, 64, 180, 192, 512]) await write(await tile(symDark, s, s <= 64 ? 0.72 : 0.62), `assets/brand/aetheris-mark-${s}.png`);
// Mobile launcher: full-bleed square (the OS applies its own mask).
await write((await tile(symDark, 1024, 0.56, 0)).flatten({ background: VANTA }), "apps/mobile/assets/brand/icon.png");

// Email header logo (emails use a vantablack frame): white wordmark, 431x80 like the old file.
await write(await onCanvas(wordDark, 431, 80), "assets/email/logo.png", "services/gateway/assets/email-logo.png");
console.log("done");
