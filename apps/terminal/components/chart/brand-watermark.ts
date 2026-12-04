import type { IPanePrimitive, IPanePrimitivePaneView, IPrimitivePaneRenderer, PaneAttachedParameter, Time } from "lightweight-charts";

/**
 * Broker branding inside a chart pane: only the small AetherisMarkets K in the bottom-left corner of the plot (as TradingView
 * shows its logo); no symbol watermark, so the plot stays clean (docs/TERMINAL-DESIGN.md §2.2). Drawn on the chart
 * canvas (bottom z-order): never takes pointer events, stays inside the pane (never on the axes) and is part of
 * `chart.takeScreenshot()`. The symbol / timeframe / name options are kept for callers but no longer drawn.
 */

/**
 * AetherisMarkets glyph (public/assets/brand/aetherismarkets-glyph.png), 836 x 659.
 *
 * The mark is raster artwork, so it is drawn with drawImage rather than as the Path2D the monochrome mark used.
 * The file carries shape in its alpha channel only, which keeps the old behaviour available: it is tinted to the
 * watermark colour through a `source-in` composite and the result cached per colour and size.
 */
const MARK_SRC = "/assets/brand/aetherismarkets-glyph.png";
const MARK_W = 836;
const MARK_H = 659;

let markImg: HTMLImageElement | null = null;
let markReady = false;
const waiting = new Set<() => void>();
const tintCache = new Map<string, HTMLCanvasElement>();

/** Starts the one load of the glyph and calls `onReady` when the first draw can use it. */
function ensureMark(onReady: () => void) {
  if (markReady) return;
  waiting.add(onReady);
  if (markImg || typeof Image === "undefined") return;
  const img = new Image();
  img.decoding = "async";
  img.onload = () => {
    markReady = true;
    for (const cb of waiting) cb();
    waiting.clear();
  };
  img.onerror = () => waiting.clear();
  img.src = MARK_SRC;
  markImg = img;
}

/** The glyph in one colour at one size, cached. Null until the artwork has loaded. */
function tintedMark(color: string, w: number, h: number): HTMLCanvasElement | null {
  if (!markReady || !markImg) return null;
  const key = `${color}@${w}x${h}`;
  const hit = tintCache.get(key);
  if (hit) return hit;
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const cx = c.getContext("2d");
  if (!cx) return null;
  cx.drawImage(markImg, 0, 0, w, h);
  cx.globalCompositeOperation = "source-in";
  cx.fillStyle = color;
  cx.fillRect(0, 0, w, h);
  tintCache.set(key, c);
  return c;
}

export interface BrandWatermarkOptions {
  symbol: string;
  tf: string;
  name: string;
  dark: boolean;
  font: string;
}

type Target = Parameters<IPrimitivePaneRenderer["draw"]>[0];

class Renderer implements IPrimitivePaneRenderer {
  constructor(private o: BrandWatermarkOptions) {}
  draw() {}
  drawBackground(target: Target) {
    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      const { width: w, height: h } = mediaSize;
      if (w < 120 || h < 80) return;
      // the AetherisMarkets glyph in the plot's bottom-left corner, the way TradingView shows its logo: small, subtle,
      // inside the pane (never on the price or time scale), drawn on the canvas so screenshots carry it
      const markH = h < 220 ? 14 : 18;
      const markW = (markH * MARK_W) / MARK_H;
      const pad = 10;
      // rasterised at 2x so the glyph stays crisp on HiDPI screens and in takeScreenshot()
      const art = tintedMark(this.o.dark ? "rgba(255,255,255,0.28)" : "rgba(15,15,20,0.26)", Math.ceil(markW * 2), Math.ceil(markH * 2));
      if (!art) return;
      ctx.save();
      ctx.drawImage(art, pad, h - pad - markH, markW, markH);
      ctx.restore();
    });
  }
}

class View implements IPanePrimitivePaneView {
  constructor(private src: BrandWatermark) {}
  zOrder() {
    return "bottom" as const;
  }
  renderer() {
    return new Renderer(this.src.options);
  }
}

export class BrandWatermark implements IPanePrimitive<Time> {
  private views: readonly IPanePrimitivePaneView[];
  private requestUpdate: (() => void) | null = null;
  constructor(public options: BrandWatermarkOptions) {
    this.views = [new View(this)];
  }
  attached(p: PaneAttachedParameter<Time>) {
    this.requestUpdate = p.requestUpdate;
    // the artwork loads once per session; redraw the pane as soon as it is there, otherwise the first chart of a
    // session would show no mark until something else happened to invalidate it
    ensureMark(() => this.requestUpdate?.());
  }
  detached() {
    this.requestUpdate = null;
  }
  paneViews() {
    return this.views;
  }
  applyOptions(patch: Partial<BrandWatermarkOptions>) {
    this.options = { ...this.options, ...patch };
    this.requestUpdate?.();
  }
}
