"use client";

/*
 * Every action the old MT5 menu bar offered, in one registry: the command palette (⌘K) lists them, the Settings menu
 * and the chart's Layout menu build their items from the same helpers. docs/TERMINAL-DESIGN.md §2.2. An Options
 * account trades options only, so the CFD actions (new order, one-click trading, the CFD chart) aren't offered on it.
 */
import * as React from "react";
import { useTheme } from "next-themes";
import {
  ArrowUpRight,
  BarChart2,
  Bell,
  BookOpen,
  Camera,
  CircleHelp,
  Columns2,
  Expand,
  EyeOff,
  Grid2x2,
  Maximize2,
  PanelBottom,
  PanelRight,
  Keyboard,
  Languages,
  LayoutTemplate,
  LogIn,
  LogOut,
  Moon,
  RefreshCw,
  Redo2,
  Rows2,
  Save,
  Settings2,
  ShoppingCart,
  Square,
  Sun,
  Undo2,
  UserPlus,
  Wallet,
  Volume2,
  X,
  Zap,
} from "lucide-react";
import { Flag } from "@aetherismarkets/ui";
import { tr, useLocale, useT } from "@aetherismarkets/i18n/react";
import { LOCALES } from "@aetherismarkets/i18n/locales";
import type { MessageKey } from "@aetherismarkets/i18n";
import { toast } from "@/lib/notify";
import { WS_KEY, useTerminal, type DrawTool, type Layout, type SideTab, type ToolboxTab, type Workspace } from "@/lib/store";
import { CHART_TYPES, TIMEFRAMES } from "@/lib/trading";
import { chartRegistry } from "@/components/chart/engine";
import { useTvStatus } from "@/lib/tv/loader";
import { openIndicatorList, openSaveTemplate } from "@/components/chart/indicators/state";
import { clearDrawings, redoDrawings, setDrawPrefs, undoDrawings, useDrawPrefs, useDrawingHistory } from "@/components/chart/drawings";
import { guestNotice, openRegister, CLIENT_AREA } from "@/lib/guest";
import type { MenuItem } from "@/components/ui/menu";
import { askConfirm } from "@/components/dialogs/confirm";
import { useModule, usePageOn } from "@/lib/features";
import { getTradeMode, productOf, useTradeMode } from "@/lib/options/mode";
import { toggleBalancesHidden, useBalancesHidden } from "@/lib/hide-balances";
import { HIDE_BALANCES_KEYS } from "@/components/ui/balances";

export function toggleFullscreen() {
  try {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen();
  } catch {
    toast.error(tr("trader.toast.fullscreenUnavailable"));
  }
}

// name/hint are the English copies; the UI renders nameKey/hintKey.
export const PRESETS: { id: string; name: string; hint: string; nameKey: MessageKey; hintKey: MessageKey; profile: string; patch: (w: Workspace) => Partial<Workspace> }[] = [
  { id: "trading", name: "Trading", hint: "Default", nameKey: "trader.preset.trading", hintKey: "trader.preset.tradingHint", profile: "Default", patch: (w) => ({ layout: "1", panels: { ...w.panels, watch: true, toolbox: true }, side: "instruments" }) },
  { id: "focus", name: "Chart focus", hint: "Charts only", nameKey: "trader.preset.chartFocus", hintKey: "trader.preset.chartFocusHint", profile: "Default", patch: (w) => ({ layout: "1", panels: { ...w.panels, watch: false } }) },
  { id: "analysis", name: "Analysis", hint: "4 charts", nameKey: "trader.preset.analysis", hintKey: "trader.preset.analysisHint", profile: "Analysis", patch: (w) => ({ layout: "4", panels: { ...w.panels, watch: true, toolbox: true }, side: "instruments" }) },
  { id: "scalper", name: "Scalper", hint: "Order book + 2 charts", nameKey: "trader.preset.scalper", hintKey: "trader.preset.scalperHint", profile: "Scalping", patch: (w) => ({ layout: "2v", panels: { ...w.panels, watch: true, toolbox: true }, side: "order" }) },
];

export const LAYOUTS: { id: Layout; label: MessageKey; hint: string; icon: React.ReactNode }[] = [
  { id: "1", label: "trader.layout.one", hint: "Alt+1", icon: <Square /> },
  { id: "2h", label: "trader.layout.twoH", hint: "Alt+2", icon: <Columns2 /> },
  { id: "2v", label: "trader.layout.twoV", hint: "Alt+3", icon: <Rows2 /> },
  { id: "4", label: "trader.layout.four", hint: "Alt+4", icon: <Grid2x2 /> },
];

export const MAX_DEVIATIONS = [null, 0, 3, 5, 10, 20, 50, 100] as const;

type Terminal = ReturnType<typeof useTerminal>;

/** "CFD" / "Options": what an account trades, for the account lists of the menus and the palette. */
const productLabel =(t: ReturnType<typeof useT>, a: { product?: string | null }) => (productOf(a) === "options" ? t("accounts.product.options") : t("accounts.product.cfd"));

export function applyPreset(T: Terminal, p: (typeof PRESETS)[number]) {
  T.setWs((w) => ({ ...p.patch(w), profile: p.profile }));
  const next = p.patch(T.ws);
  if (next.layout) T.setLayout(next.layout);
  toast(tr("trader.toast.layoutApplied", { name: tr(p.nameKey) }));
}

/** The positions / orders / history section below the chart (the page scrolls down to it). */
export const ACTIVITY_ID = "k-activity";
/** Full chart renders the side column only as an overlay the shell owns; the chart asks for it with this. */
export const PEEK_EVENT = "aetherismarkets:peek";

/** Scroll the page down to the positions section (Delta-style full-page scroll). */
export function scrollToActivity() {
  document.getElementById(ACTIVITY_ID)?.scrollIntoView({ behavior: "smooth", block: "start" });
}

/** Scroll back up to the chart. */
export function scrollToChart() {
  window.scrollTo({ top: 0, behavior: "smooth" });
}

/** Open a tab of the positions section: scroll down to it (full page), or show the panel under the chart (split). */
export function openActivity(T: Terminal, tab: ToolboxTab) {
  T.setWs({ toolboxTab: tab });
  T.togglePanel("toolbox", true);
  if (T.ws.posLayout !== "split") requestAnimationFrame(scrollToActivity);
}

/** Positions below the chart with a page scroll, or in a panel under the chart on the first screen. */
export function setPositionsLayout(T: Terminal, v: "page" | "split") {
  if (T.ws.posLayout === v) return;
  T.setWs((w) => ({ posLayout: v, panels: { ...w.panels, toolbox: true } }));
  if (v === "split") window.scrollTo({ top: 0 });
}

/** Show a tab of the right-hand column (Instruments | Order book | Navigator), opening the column. With `toggle`, the
 *  same tab again closes the column (Ctrl+M, Ctrl+B). */
export function showSide(T: Terminal, tab: SideTab, toggle = false) {
  if (toggle && T.ws.panels.watch && T.ws.side === tab) return T.togglePanel("watch", false);
  T.setWs((w) => ({ side: tab, panels: { ...w.panels, watch: true } }));
}

/** Save the layout now (charts, indicators, drawings, panels): the chart toolbar's Save. The workspace also saves
 *  itself on every change; this is the explicit action traders look for. */
export function saveLayout(T: Terminal) {
  try {
    localStorage.setItem(WS_KEY, JSON.stringify(T.ws));
    toast.success(tr("chart.toolbar.layoutSaved"), { description: tr("chart.toolbar.layoutSavedText") });
  } catch {
    /* storage blocked: the workspace lives for this session only */
  }
}

/** "Full chart": the chart covers the window; an edge arrow slides the instruments back in. */
export function toggleFullChart(T: Terminal, v?: boolean) {
  T.setUi({ fullChart: v ?? !T.ui.fullChart });
}

export function toggleOneClick(T: Terminal) {
  if (T.readOnly) return;
  if (T.guest) return void guestNotice(tr("trader.oneClick.name"));
  // one-click trading places CFD orders: not on an Options account
  if (getTradeMode() === "options") return void toast(tr("accounts.product.optionsOnly"), { id: "product-options-only" });
  const v = !T.ws.oneClick;
  T.setWs({ oneClick: v });
  toast(v ? tr("trader.oneClick.enabled") : tr("trader.oneClick.disabled"), { description: v ? tr("desk.op.oneClickOn") : tr("desk.op.oneClickOff") });
}

/** Grid, presets, panels and reset: the chart's Layout menu and Settings › Layout and panels. */
export function useLayoutItems(): MenuItem[] {
  const T = useTerminal();
  const t = useT();
  const options = useTradeMode() === "options";
  return [
    ...(options
      ? []
      : ([
          { header: t("desk.ch.grid") },
          ...LAYOUTS.map((l) => ({ label: t(l.label), icon: l.icon, hint: l.hint, checked: T.ws.layout === l.id, onSelect: () => T.setLayout(l.id) })),
          "sep",
        ] as MenuItem[])),
    { header: t("desk.set.presets") },
    ...PRESETS.map((p) => ({ label: t(p.nameKey), hint: t(p.hintKey), icon: <LayoutTemplate />, onSelect: () => applyPreset(T, p) })),
    "sep",
    { header: t("desk.set.panels") },
    { label: options ? t("trader.opt.inst.title") : t("desk.side.instruments"), icon: <PanelRight />, checked: T.ws.panels.watch && T.ws.side === "instruments", hint: "Ctrl+M", keepOpen: true, onSelect: () => showSide(T, "instruments", true) },
    ...(options ? [{ label: t("desk.ob.title"), checked: T.ws.panels.watch && T.ws.side === "book", hint: "Ctrl+B", keepOpen: true, onSelect: () => showSide(T, "book", true) } as MenuItem] : []),
    ...(options ? [] : [{ label: t("desk.panel.navigator"), checked: T.ws.panels.watch && T.ws.side === "navigator", keepOpen: true, onSelect: () => showSide(T, "navigator", true) } as MenuItem]),
    { label: t("desk.ch.fullChart"), icon: <Maximize2 />, checked: T.ui.fullChart, hint: "Shift+F", onSelect: () => toggleFullChart(T) },
    { header: t("desk.pl.title") },
    { label: t("desk.pl.page"), icon: <Rows2 />, checked: T.ws.posLayout !== "split", onSelect: () => setPositionsLayout(T, "page") },
    { label: t("desk.pl.split"), icon: <PanelBottom />, checked: T.ws.posLayout === "split", onSelect: () => setPositionsLayout(T, "split") },
    { label: t("desk.panel.activity"), hint: "Ctrl+T", onSelect: () => openActivity(T, T.ws.toolboxTab) },
    "sep",
    { label: t("desk.set.reset"), icon: <RefreshCw />, onSelect: () => T.resetWorkspace() },
  ];
}

/** The ☰ menu at the left of the top bar (MT5 web style): accounts, chart, trading, appearance, help. */
export function useMainMenuItems(): MenuItem[] {
  const T = useTerminal();
  const t = useT();
  const lang = useLocale();
  const { resolvedTheme, setTheme } = useTheme();
  const layout = useLayoutItems();
  const pageOn = usePageOn();
  const options = useTradeMode() === "options";
  const hidden = useBalancesHidden();
  const tab = T.activeTab;
  const ro = T.readOnly || T.guest;
  // TradingView charts: chart type and indicators are the library's (its templates live in its header)
  const tv = useTvStatus() !== "missing";
  const tvh = () => chartRegistry.get(tab.id)?.tv;
  const accounts: MenuItem[] = T.guest
    ? [
        { label: t("trader.guest.logInToTrade"), icon: <LogIn />, onSelect: () => T.openLogin() },
        { label: t("trader.guest.openAccount"), icon: <UserPlus />, onSelect: openRegister },
      ]
    : [
        // hint: LIVE / DEMO and what the account trades (an Options account opens the options workspace)
        ...T.accounts.map((a) => ({ label: `${a.login}${a.nickname ? ` · ${a.nickname}` : ""}`, hint: `${t.dyn(`trader.accountType.${a.type}`, a.type)} · ${productLabel(t, a)}`, checked: a.login === T.account.login, onSelect: () => a.login !== T.account.login && T.switchAccount(a.login) }) as MenuItem),
        "sep",
        ...(T.engine ? [{ label: t("desk.acc.logInAnother"), icon: <LogIn />, onSelect: () => T.openLogin() } as MenuItem] : []),
        { label: t("desk.acc.openNew"), icon: <UserPlus />, onSelect: () => window.open(`${CLIENT_AREA}/accounts`, "_blank") },
        { label: t("desk.acc.manage"), icon: <ArrowUpRight />, onSelect: () => window.open(`${CLIENT_AREA}/accounts`, "_blank") },
      ];
  const chart: MenuItem[] = [
    { header: t("desk.ch.type") },
    ...CHART_TYPES.map((ct) => ({ label: t(`trader.chartType.${ct}`), checked: !tv && tab.type === ct, onSelect: () => (tv ? tvh()?.chartType(ct) : T.updateTab(tab.id, { type: ct })) }) as MenuItem),
    "sep",
    { label: t("trader.menu.indicatorsList"), hint: "Ctrl+I", icon: <BarChart2 />, onSelect: () => (tv ? tvh()?.indicators() : openIndicatorList(tab.id)) },
    ...(tv ? [] : [{ label: t("trader.menu.saveTemplate"), onSelect: () => openSaveTemplate(tab.id) } as MenuItem]),
    { label: t("trader.menu.saveAsPicture"), icon: <Camera />, onSelect: () => chartRegistry.get(tab.id)?.screenshot() },
    "sep",
    ...layout,
  ];
  return [
    { header: T.guest ? t("desk.menu.guest") : `${T.account.login} · ${T.account.server}` },
    { label: t("desk.menu.accounts"), icon: <Wallet />, items: accounts },
    // an Options account has no CFD chart (the options workspace draws its own): only the layout and panels
    options ? { label: t("desk.ch.layout"), icon: <LayoutTemplate />, items: layout } : { label: t("desk.menu.chart"), icon: <BarChart2 />, items: chart },
    ...(options ? [] : [{ label: t("desk.set.oneClick"), icon: <Zap />, hint: "F10", checked: T.ws.oneClick && !ro, disabled: ro, onSelect: () => toggleOneClick(T) } as MenuItem]),
    "sep",
    { label: resolvedTheme === "light" ? t("desk.menu.darkTheme") : t("desk.menu.lightTheme"), icon: resolvedTheme === "light" ? <Moon /> : <Sun />, onSelect: () => setTheme(resolvedTheme === "light" ? "dark" : "light") },
    { label: t("desk.set.language"), icon: <Languages />, hint: lang.info.name, items: LOCALES.map((l) => ({ label: l.name, icon: <Flag country={l.flag} className="size-3.5" />, hint: l.code === "en" ? undefined : l.english, checked: lang.locale === l.code, onSelect: () => void lang.setLocale(l.code) })) },
    { label: t("desk.set.sounds"), icon: <Volume2 />, checked: T.ws.sound, onSelect: () => (T.setWs({ sound: !T.ws.sound }), toast(T.ws.sound ? t("trader.toast.soundsOff") : t("trader.toast.soundsOn"))) },
    // masks the account amounts (balance, equity, P&L, margin…) on this device: lib/hide-balances.ts
    ...(T.guest ? [] : [{ label: t("desk.top.hideBalances"), icon: <EyeOff />, hint: HIDE_BALANCES_KEYS, checked: hidden, keepOpen: true, onSelect: toggleBalancesHidden } as MenuItem]),
    // slippage of CFD market orders
    ...(T.guest || options
      ? []
      : ([
          {
            label: t("desk.set.maxDeviation"),
            hint: T.ws.maxDeviation === null ? t("trader.menu.anyPrice") : t("trader.menu.points", { count: T.ws.maxDeviation }),
            items: MAX_DEVIATIONS.map((d) => ({ label: d === null ? t("trader.menu.anyPrice") : t("trader.menu.points", { count: d }), checked: T.ws.maxDeviation === d, onSelect: () => T.setWs({ maxDeviation: d }) })),
          },
        ] as MenuItem[])),
    { label: t("desk.set.fullScreen"), icon: <Expand />, hint: "F11", onSelect: toggleFullscreen },
    { label: t("desk.set.all"), icon: <Settings2 />, onSelect: () => T.setUi({ options: true }) },
    "sep",
    { label: t("desk.set.shortcuts"), icon: <Keyboard />, hint: "F1", onSelect: () => T.setUi({ shortcuts: true }) },
    { label: t("desk.help.glossary"), icon: <BookOpen />, onSelect: () => T.setUi({ glossary: true }) },
    { label: t("desk.help.tour"), icon: <CircleHelp />, onSelect: () => T.setUi({ tour: true }) },
    ...(pageOn("/academy") ? [{ label: t("desk.help.topics"), icon: <ArrowUpRight />, onSelect: () => window.open(`${CLIENT_AREA}/academy`, "_blank") }] : []),
    ...(pageOn("/support") ? [{ label: t("desk.help.support"), icon: <ArrowUpRight />, onSelect: () => window.open(`${CLIENT_AREA}/support`, "_blank") }] : []),
    { label: t("desk.help.about"), onSelect: () => T.setUi({ about: true }) },
  ];
}

export interface Command {
  id: string;
  group: "trade" | "chart" | "view" | "account" | "help";
  label: string;
  hint?: string;
  icon?: React.ReactNode;
  /** extra words to match (English names too, so "options" or "file" still finds things in any language) */
  keywords?: string;
  checked?: boolean;
  disabled?: boolean;
  run: () => void;
}

/** Every action, for the command palette. */
export function useCommands(): Command[] {
  const T = useTerminal();
  const t = useT();
  const lang = useLocale();
  const { resolvedTheme, setTheme } = useTheme();
  // CFD or options: the active account's product (lib/options/mode.ts), not a choice
  const options = useTradeMode() === "options";
  const hidden = useBalancesHidden();
  // what the broker switched off: its toolbox tabs and Client Area links aren't offered
  const pageOn = usePageOn();
  const tabOn: Partial<Record<ToolboxTab, boolean>> = { news: useModule("news"), calendar: useModule("calendar"), ai: useModule("ai_assistant") };
  const tab = T.activeTab;
  const reg = () => chartRegistry.get(tab.id);
  const ro = T.readOnly || T.guest;
  const prefs = useDrawPrefs();
  const history = useDrawingHistory(tab);
  // TradingView charts: the chart commands drive the library (its tools, indicators, undo); our drawing state is unused
  const tv = useTvStatus() !== "missing";
  const tvh = () => reg()?.tv;
  const draw = (tool: DrawTool, tvTool: string) => () => (tv ? tvh()?.tool(tvTool) : T.setDrawTool(tool));
  const c: Command[] = [];
  const add = (x: Command) => c.push(x);

  // trading (CFD orders: not on an Options account, which still closes the CFD positions it holds)
  if (!options) {
    add({ id: "new-order", group: "trade", label: t("trader.newOrder"), hint: "F9", icon: <ShoppingCart />, keywords: "new order buy sell trade ticket", disabled: T.readOnly, run: () => T.openNewOrder() });
    add({ id: "one-click", group: "trade", label: t("desk.set.oneClick"), hint: "F10", icon: <Zap />, keywords: "one click instant", checked: T.ws.oneClick && !ro, disabled: ro, run: () => toggleOneClick(T) });
  }
  if (!T.guest && !T.readOnly && (!options || T.positions.length > 0 || T.pendings.length > 0)) {
    const bulk = (label: string, all: boolean, run: () => void) => () => askConfirm({ title: `${label}?`, text: all ? t("desk.cf.closeAllText", { count: T.positions.length }) : t("desk.cf.closeSomeText"), confirmLabel: label, run });
    add({ id: "close-all", group: "trade", label: t("toolbox.bulk.closeAll"), icon: <X />, keywords: "close all positions bulk", disabled: !T.positions.length, run: bulk(t("toolbox.bulk.closeAll"), true, () => T.bulkClose("all")) });
    add({ id: "close-profit", group: "trade", label: t("toolbox.bulk.closeProfitable"), keywords: "close profitable winners", disabled: !T.positions.length, run: bulk(t("toolbox.bulk.closeProfitable"), false, () => T.bulkClose("profit")) });
    add({ id: "close-loss", group: "trade", label: t("toolbox.bulk.closeLosing"), keywords: "close losing losers", disabled: !T.positions.length, run: bulk(t("toolbox.bulk.closeLosing"), false, () => T.bulkClose("loss")) });
    add({ id: "cancel-pend", group: "trade", label: t("toolbox.bulk.cancelPendings"), keywords: "cancel delete pending orders", disabled: !T.pendings.length, run: () => askConfirm({ title: `${t("toolbox.bulk.cancelPendings")}?`, text: t("desk.cf.cancelText", { count: T.pendings.length }), confirmLabel: t("toolbox.bulk.cancelPendings"), run: () => T.cancelAllPendings() }) });
    add({ id: "breakeven", group: "trade", label: t("desk.act.breakevenAll"), keywords: "breakeven stop loss entry script", disabled: !T.positions.length, run: () => T.positions.forEach((p) => T.modifyPosition(p.ticket, { sl: p.openPrice })) });
  }
  add({ id: "alerts", group: "trade", label: t("trader.menu.priceAlerts"), icon: <Bell />, keywords: "alert alarm notify price", run: () => openActivity(T, "alerts") });
  add({ id: "settings", group: "trade", label: t("desk.set.all"), icon: <Settings2 />, keywords: "settings options preferences max deviation slippage default lot sound tools", run: () => T.setUi({ options: true }) });

  // chart
  add({ id: "indicators", group: "chart", label: t("trader.menu.indicatorsList"), hint: "Ctrl+I", icon: <BarChart2 />, keywords: "indicators insert rsi macd ema", run: () => (tv ? tvh()?.indicators() : openIndicatorList(tab.id)) });
  add({ id: "new-tab", group: "chart", label: t("trader.menu.newChartTab"), keywords: "new chart tab file", run: () => T.addTab() });
  add({ id: "close-tab", group: "chart", label: t("trader.menu.closeChart"), keywords: "close chart tab file", disabled: T.ws.tabs.length <= 1, run: () => T.closeTab(tab.id) });
  for (const tf of TIMEFRAMES) add({ id: `tf-${tf}`, group: "chart", label: `${t("trader.menu.timeframes")}: ${tf}`, keywords: `timeframe ${tf}`, checked: tab.tf === tf, run: () => T.updateTab(tab.id, tv ? { tf } : { tf, drawings: tab.tf === tf ? tab.drawings : [] }) });
  for (const ct of CHART_TYPES) add({ id: `type-${ct}`, group: "chart", label: `${t("desk.ch.type")}: ${t(`trader.chartType.${ct}`)}`, keywords: `chart type ${ct}`, checked: !tv && tab.type === ct, run: () => (tv ? tvh()?.chartType(ct) : T.updateTab(tab.id, { type: ct })) });
  for (const l of LAYOUTS) add({ id: `layout-${l.id}`, group: "chart", label: `${t("desk.ch.layout")}: ${t(l.label)}`, hint: l.hint, icon: l.icon, keywords: "layout grid charts split", checked: T.ws.layout === l.id, run: () => T.setLayout(l.id) });
  if (!tv) add({ id: "crosshair", group: "chart", label: t("chart.toolbar.crosshair"), hint: "Ctrl+F", keywords: "crosshair cursor", run: () => T.setDrawTool(T.drawTool === "crosshair" ? "cursor" : "crosshair") });
  add({ id: "hline", group: "chart", label: t("trader.menu.horizontalLine"), keywords: "draw object insert line", run: draw("hline", "horizontal_line") });
  add({ id: "trend", group: "chart", label: t("trader.menu.trendLine"), keywords: "draw object insert trend", run: draw("trend", "trend_line") });
  add({ id: "fib", group: "chart", label: t("trader.menu.fibonacci"), keywords: "draw object insert fibonacci", run: draw("fib", "fib_retracement") });
  add({ id: "rect", group: "chart", label: t("trader.menu.rectangle"), keywords: "draw object insert rectangle box", run: draw("rect", "rectangle") });
  add({ id: "brush", group: "chart", label: t("chart.tool.brush"), keywords: "draw object brush freehand pen pencil", run: draw("brush", "brush") });
  add({ id: "text", group: "chart", label: t("chart.tool.text"), keywords: "draw object text note label", run: draw("text", "text") });
  add({ id: "ruler", group: "chart", label: t("chart.tool.ruler"), keywords: "ruler measure distance range", run: draw("ruler", "measure") });
  add({ id: "magnet", group: "chart", label: t("chart.tool.magnet"), keywords: "magnet snap ohlc drawings", checked: !tv && prefs.magnet, run: () => (tv ? tvh()?.toggle("magnet") : setDrawPrefs({ magnet: !prefs.magnet })) });
  add({ id: "lock-drawings", group: "chart", label: t(!tv && prefs.locked ? "chart.tool.unlock" : "chart.tool.lock"), keywords: "lock unlock drawings objects", checked: !tv && prefs.locked, run: () => (tv ? tvh()?.toggle("lock") : setDrawPrefs({ locked: !prefs.locked })) });
  add({ id: "hide-drawings", group: "chart", label: t(!tv && prefs.hidden ? "chart.tool.show" : "chart.tool.hide"), keywords: "hide show drawings objects", checked: !tv && prefs.hidden, run: () => (tv ? tvh()?.toggle("hide") : setDrawPrefs({ hidden: !prefs.hidden })) });
  add({ id: "draw-undo", group: "chart", label: t("chart.toolbar.undo"), hint: "Ctrl+Z", icon: <Undo2 />, keywords: "undo drawing back", disabled: !tv && !history.canUndo, run: () => (tv ? tvh()?.undo() : undoDrawings(T, tab.id)) });
  add({ id: "draw-redo", group: "chart", label: t("chart.toolbar.redo"), hint: "Ctrl+Shift+Z", icon: <Redo2 />, keywords: "redo drawing again", disabled: !tv && !history.canRedo, run: () => (tv ? tvh()?.redo() : redoDrawings(T, tab.id)) });
  add({ id: "del-objects", group: "chart", label: t("trader.menu.deleteAllObjects"), keywords: "delete drawings objects clear", disabled: !tv && !tab.drawings.length, run: () => (tv ? tvh()?.removeDrawings() : void clearDrawings(T, tab.id)) });
  add({ id: "save-layout", group: "chart", label: t("chart.toolbar.saveLayout"), icon: <Save />, keywords: "save layout workspace profile", run: () => saveLayout(T) });
  add({ id: "zoom-in", group: "chart", label: t("trader.menu.zoomIn"), hint: "+", keywords: "zoom in", run: () => reg()?.zoom(1) });
  add({ id: "zoom-out", group: "chart", label: t("trader.menu.zoomOut"), hint: "−", keywords: "zoom out", run: () => reg()?.zoom(-1) });
  add({ id: "fit", group: "chart", label: t("desk.ch.fit"), keywords: "reset view fit", run: () => reg()?.fit() });
  add({ id: "shot", group: "chart", label: t("trader.menu.saveAsPicture"), icon: <Camera />, keywords: "screenshot picture image save", run: () => reg()?.screenshot() });
  if (!tv) add({ id: "save-tpl", group: "chart", label: t("trader.menu.saveTemplate"), keywords: "template save", run: () => openSaveTemplate(tab.id) });

  // view
  add({ id: "p-watch", group: "view", label: options ? t("trader.opt.inst.title") : t("desk.side.instruments"), hint: "Ctrl+M", keywords: "market watch instruments symbols panel toggle view", checked: T.ws.panels.watch && T.ws.side === "instruments", run: () => showSide(T, "instruments", true) });
  if (options) add({ id: "p-book", group: "view", label: t("desk.ob.title"), hint: "Ctrl+B", keywords: "order book depth dom ladder", checked: T.ws.panels.watch && T.ws.side === "book", run: () => showSide(T, "book", true) });
  add({ id: "p-box", group: "view", label: t("desk.panel.activity"), hint: "Ctrl+T", keywords: "toolbox positions orders panel scroll", run: () => openActivity(T, T.ws.toolboxTab) });
  if (!options) add({ id: "p-nav", group: "view", label: t("desk.panel.navigator"), keywords: "navigator scripts strategies", checked: T.ws.panels.watch && T.ws.side === "navigator", run: () => showSide(T, "navigator", true) });
  add({ id: "full-chart", group: "view", label: t("desk.ch.fullChart"), hint: "Shift+F", icon: <Maximize2 />, keywords: "full chart maximise chart hide panels", checked: T.ui.fullChart, run: () => toggleFullChart(T) });
  for (const p of PRESETS) add({ id: `preset-${p.id}`, group: "view", label: `${t("desk.set.presets")}: ${t(p.nameKey)}`, hint: t(p.hintKey), keywords: `layout preset profile ${p.name}`, run: () => applyPreset(T, p) });
  // Exposure and the AI Trader are about CFD positions (toolbox.tsx offers them on CFD accounts only)
  const tabs: [ToolboxTab, string][] = [
    ["history", t("toolbox.tab.history")],
    ...(options ? [] : [["exposure", t("toolbox.tab.exposure")] as [ToolboxTab, string]]),
    ["news", t("toolbox.tab.news")],
    ["calendar", t("toolbox.tab.calendar")],
    ["journal", t("toolbox.tab.journal")],
    ...(options ? [] : [["ai", t("toolbox.tab.ai")] as [ToolboxTab, string]]),
  ];
  for (const [k, label] of tabs) if (tabOn[k] !== false) add({ id: `tab-${k}`, group: "view", label, keywords: `${k} tab toolbox`, run: () => openActivity(T, k) });
  add({ id: "dark", group: "view", label: `${t("desk.set.theme")}: ${t("desk.set.dark")}`, icon: <Moon />, keywords: "dark theme night", checked: resolvedTheme !== "light", run: () => setTheme("dark") });
  add({ id: "light", group: "view", label: `${t("desk.set.theme")}: ${t("desk.set.light")}`, icon: <Sun />, keywords: "light theme day", checked: resolvedTheme === "light", run: () => setTheme("light") });
  for (const l of LOCALES) add({ id: `lang-${l.code}`, group: "view", label: `${t("desk.set.language")}: ${l.name}`, icon: <Flag country={l.flag} className="size-3.5" />, keywords: `language ${l.english} ${l.code}`, checked: lang.locale === l.code, run: () => void lang.setLocale(l.code) });
  add({ id: "full", group: "view", label: t("desk.set.fullScreen"), hint: "F11", icon: <Expand />, keywords: "fullscreen full screen", run: toggleFullscreen });
  add({ id: "reset", group: "view", label: t("desk.set.reset"), keywords: "reset workspace default", run: () => T.resetWorkspace() });
  add({ id: "sounds", group: "view", label: t("desk.set.sounds"), icon: <Volume2 />, keywords: "sound audio beep", checked: T.ws.sound, run: () => T.setWs({ sound: !T.ws.sound }) });
  if (!T.guest) add({ id: "hide-balances", group: "view", label: t("desk.top.hideBalances"), hint: HIDE_BALANCES_KEYS, icon: <EyeOff />, keywords: "hide show balances balance equity margin money amounts privacy mask", checked: hidden, run: toggleBalancesHidden });

  // account
  if (T.guest) {
    add({ id: "login", group: "account", label: t("trader.guest.logInToTrade"), icon: <LogIn />, keywords: "log in login sign in", run: () => T.openLogin() });
    add({ id: "register", group: "account", label: t("trader.guest.openAccount"), icon: <UserPlus />, keywords: "register open account sign up", run: openRegister });
  } else {
    // "options" / "cfd" finds the account of that product
    for (const a of T.accounts)
      if (a.login !== T.account.login) add({ id: `acc-${a.login}`, group: "account", label: `${t("trader.account.switch")}: ${a.login} · ${productLabel(t, a)}`, keywords: `account switch ${a.type} ${productOf(a)} ${a.group} ${a.nickname ?? ""}`, run: () => T.switchAccount(a.login) });
    if (T.engine) add({ id: "login-another", group: "account", label: t("desk.acc.logInAnother"), icon: <LogIn />, keywords: "log in login another account", run: () => T.openLogin() });
    add({ id: "open-acc", group: "account", label: t("desk.acc.openNew"), icon: <UserPlus />, keywords: "open new account register", run: () => window.open(`${CLIENT_AREA}/accounts`, "_blank") });
    if (T.account.type === "demo") add({ id: "refill", group: "account", label: t("trader.menu.refillDemo", { count: T.refillsLeft }), icon: <RefreshCw />, keywords: "refill top up demo balance reset", run: () => T.refillDemo() });
    else if (pageOn("/wallet")) add({ id: "deposit", group: "account", label: t("desk.top.deposit"), icon: <Wallet />, keywords: "deposit fund wallet money", run: () => window.open(`${CLIENT_AREA}/wallet`, "_blank") });
    add({ id: "client-area", group: "account", label: t("trader.dashboard"), icon: <ArrowUpRight />, keywords: "dashboard client area portal", run: () => window.open(CLIENT_AREA, "_blank") });
    add({ id: "profile", group: "account", label: t("trader.account.profileSecurity"), keywords: "profile security password", run: () => window.open(`${CLIENT_AREA}/profile`, "_blank") });
    add({ id: "logout", group: "account", label: t("trader.menu.logOut"), icon: <LogOut />, keywords: "log out logout sign out exit", run: () => T.logout() });
  }

  // help
  add({ id: "tour", group: "help", label: t("desk.help.tour"), icon: <CircleHelp />, keywords: "tour welcome onboarding help", run: () => T.setUi({ tour: true }) });
  add({ id: "glossary", group: "help", label: t("desk.help.glossary"), icon: <BookOpen />, keywords: "glossary terms margin pip lot explain", run: () => T.setUi({ glossary: true }) });
  add({ id: "keys", group: "help", label: t("desk.set.shortcuts"), hint: "F1", icon: <Keyboard />, keywords: "keyboard shortcuts hotkeys keys", run: () => T.setUi({ shortcuts: true }) });
  if (pageOn("/academy")) add({ id: "topics", group: "help", label: t("desk.help.topics"), keywords: "help academy topics learn", run: () => window.open(`${CLIENT_AREA}/academy`, "_blank") });
  if (pageOn("/support")) add({ id: "support", group: "help", label: t("desk.help.support"), keywords: "support contact chat", run: () => window.open(`${CLIENT_AREA}/support`, "_blank") });
  add({ id: "about", group: "help", label: t("desk.help.about"), keywords: "about version", run: () => T.setUi({ about: true }) });
  // the chart commands act on the CFD chart workspace, which an Options account doesn't show
  return options ? c.filter((x) => x.group !== "chart") : c;
}

export const COMMAND_GROUPS: Command["group"][] = ["trade", "chart", "view", "account", "help"];
