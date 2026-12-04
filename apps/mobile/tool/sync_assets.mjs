// Copies the shared AetherisMarkets assets into the Flutter app and draws its brand images. Run from the repo root after the
// repo's `pnpm install` (sharp, geist and flag-icons come from the root node_modules):
//
//   node apps/mobile/tool/sync_assets.mjs
//   cd apps/mobile && dart run flutter_launcher_icons && dart run flutter_native_splash:create
//
// Writes (everything below apps/mobile, rewritten on every run):
// - assets/brand/: the logos (aetherismarkets-logo-on-light.png, aetherismarkets-logo-on-dark.png, aetherismarkets-mark.png,
//   aetherismarkets-mark-tile.png, aetherismarkets-glyph.png, aetherismarkets_logo_black.png, aetherismarkets_logo_white.png) and
//   the images drawn from the AetherisMarkets mark (the red tile on the canvas #07070A), after the old Expo app's
//   recipe (git show df273f4^:apps/mobile/scripts/brand-assets.mjs):
//     icon.png                     1024 px, opaque: the launcher icon (legacy Android, web)
//     adaptive-icon.png            1024 px, transparent: the adaptive icon's foreground (background is #07070A)
//     adaptive-icon-monochrome.png 1024 px, white on transparent: Android 13 themed icons
//     splash.png                   600 px wide ember mark: the launch screen before Android 12 (xxxhdpi)
//     splash-android12.png         1152 px, the mark inside the 768 px circle Android 12+ shows
// - android/app/src/main/res/drawable-*dpi/ic_stat_aetherismarkets.png: the status-bar notification icon (white mark on
//   transparent, 24 dp)
// - assets/coins/*.svg, assets/stocks/*.svg, assets/people/*.jpg: copies of the repo assets/
// - assets/flags/<cc>.png: round-ready square flags (flag-icons 1x1, the web's `fi fis`) as 72 px PNGs
// - assets/fonts/: Geist and Geist Mono (Regular, Medium, SemiBold, Bold) with their licence (OFL). Plus Jakarta Sans
//   is committed in assets/fonts/ already (static instances of google/fonts ofl/plusjakartasans, OFL).
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const app = join(dirname(fileURLToPath(import.meta.url)), "..");
const root = join(app, "..", "..");
const require = createRequire(join(root, "package.json"));
const sharp = require("sharp");

const BG = "#07070A";

const out = (...p) => join(app, ...p);
const fresh = (dir) => {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
};

/* ---------------- brand ---------------- */

const brandDir = out("assets", "brand");
fresh(brandDir);
// The AetherisMarkets artwork is raster and full colour: the wordmark ships in two inks (the app picks one by theme),
// the mark is the red tile, and `glyph` is the knocked-out shape in alpha only, which is what still takes a tint.
for (const f of ["aetherismarkets-logo-on-light.png", "aetherismarkets-logo-on-dark.png", "aetherismarkets-mark.png", "aetherismarkets-mark-tile.png", "aetherismarkets-glyph.png"]) {
  copyFileSync(join(root, "assets", "brand", f), join(brandDir, f));
}
for (const f of ["aetherismarkets_logo_black.png", "aetherismarkets_logo_white.png"]) copyFileSync(join(root, "brand", f), join(brandDir, f));

const TILE = join(root, "assets", "brand", "aetherismarkets-mark-tile.png");
const GLYPH = join(root, "assets", "brand", "aetherismarkets-glyph.png");

// The chart's watermark is drawn by assets/chart/chart.html, and the loopback server behind that page serves
// assets/chart/ and nothing else — so the glyph needs its own copy there (small size: it draws at ~18 px).
copyFileSync(join(root, "assets", "brand", "aetherismarkets-glyph-128.png"), out("assets", "chart", "aetherismarkets-glyph.png"));

/** `art` scaled to `scale` of `size` and centred on a `size` square of `bg`. */
async function onSquare(size, bg, art, scale) {
  const w = Math.round(size * scale);
  const m = await sharp(art).resize({ width: w }).png().toBuffer();
  const meta = await sharp(m).metadata();
  const base = sharp({ create: { width: size, height: size, channels: 4, background: bg } });
  return base.composite([{ input: m, left: Math.round((size - w) / 2), top: Math.round((size - meta.height) / 2) }]).png();
}
/** The glyph (alpha only) flooded with one colour — the raster stand-in for the old `fill="…"` swap. */
const tinted = async (color) => {
  const { width, height } = await sharp(GLYPH).metadata();
  return sharp({ create: { width, height, channels: 4, background: color } })
    .composite([{ input: GLYPH, blend: "dest-in" }])
    .png()
    .toBuffer();
};
const CLEAR = { r: 0, g: 0, b: 0, alpha: 0 };

// launcher icon: opaque, the mark on the canvas colour
await sharp(await (await onSquare(1024, BG, TILE, 0.56)).toBuffer()).removeAlpha().png().toFile(join(brandDir, "icon.png"));
// adaptive icon foreground: the mark alone (inside the 66 % safe zone), on the #07070A background layer
await (await onSquare(1024, CLEAR, TILE, 0.42)).toFile(join(brandDir, "adaptive-icon.png"));
// Android 13 themed icons are a single-colour stencil, so they take the glyph rather than the full-colour tile
await (await onSquare(1024, CLEAR, await tinted("#FFFFFF"), 0.42)).toFile(join(brandDir, "adaptive-icon-monochrome.png"));
// launch screen: the mark on the canvas colour
await sharp(TILE).resize({ width: 600 }).png().toFile(join(brandDir, "splash.png"));
// Android 12+: a 1152 px icon whose visible part is the centre 768 px circle
await (await onSquare(1152, CLEAR, TILE, 0.4)).toFile(join(brandDir, "splash-android12.png"));

// status-bar notification icon: Android draws it as a white stencil, so it takes the glyph, 24 dp per density
const whiteGlyph = await tinted("#FFFFFF");
const DENSITIES = { mdpi: 24, hdpi: 36, xhdpi: 48, xxhdpi: 72, xxxhdpi: 96 };
for (const [d, px] of Object.entries(DENSITIES)) {
  const dir = out("android", "app", "src", "main", "res", `drawable-${d}`);
  mkdirSync(dir, { recursive: true });
  await (await onSquare(px, CLEAR, whiteGlyph, 0.8)).toFile(join(dir, "ic_stat_aetherismarkets.png"));
}

/* ---------------- shared pictures ---------------- */

for (const [from, to, ext] of [
  [join(root, "assets", "coins"), out("assets", "coins"), ".svg"],
  [join(root, "assets", "stocks"), out("assets", "stocks"), ".svg"],
  [join(root, "assets", "people"), out("assets", "people"), ".jpg"],
]) {
  fresh(to);
  for (const f of readdirSync(from).filter((x) => x.endsWith(ext))) copyFileSync(join(from, f), join(to, f));
}

/* ---------------- flags ---------------- */

const flagSrc = join(dirname(require.resolve("flag-icons/package.json", { paths: [join(root, "packages", "ui")] })), "flags", "1x1");
const flagDir = out("assets", "flags");
fresh(flagDir);
let flags = 0;
for (const f of readdirSync(flagSrc).filter((x) => x.endsWith(".svg"))) {
  await sharp(join(flagSrc, f), { density: 300 }).resize(72, 72).png({ palette: true, quality: 95, compressionLevel: 9 }).toFile(join(flagDir, f.replace(/\.svg$/, ".png")));
  flags++;
}

/* ---------------- fonts ---------------- */

const fontDir = out("assets", "fonts");
mkdirSync(fontDir, { recursive: true });
// geist's package.json is not exported: take the package folder the Client Area links to (pnpm)
const geist = join(root, "apps", "crm", "node_modules", "geist");
const WEIGHTS = ["Regular", "Medium", "SemiBold", "Bold"];
for (const w of WEIGHTS) {
  copyFileSync(join(geist, "dist", "fonts", "geist-sans", `Geist-${w}.ttf`), join(fontDir, `Geist-${w}.ttf`));
  copyFileSync(join(geist, "dist", "fonts", "geist-mono", `GeistMono-${w}.ttf`), join(fontDir, `GeistMono-${w}.ttf`));
}
copyFileSync(join(geist, "LICENSE.txt"), join(fontDir, "Geist-OFL.txt"));
if (!existsSync(join(fontDir, "PlusJakartaSans-Regular.ttf"))) console.warn("assets/fonts: Plus Jakarta Sans is missing (see the header)");

console.log(`brand images, ${flags} flags, coins, stocks, people and Geist fonts written`);
