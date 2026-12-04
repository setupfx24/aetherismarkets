// AetherisMarkets Trader, full screen (its own route above the Client Area; back returns to it). The web's PHONE layout
// (apps/terminal/components/mobile/mobile-terminal.tsx) in the app's iOS look:
//   header      back · one line: login, Live / Demo (Options, read-only), equity, floating P&L · bell
//   CFD         Watchlist · Chart · Trade · History · Account (bottom bar; the chart opens first)
//   Options     its own body and bottom bar (options/options_terminal.dart)
// An account trades one product: a CFD account shows the CFD body, an Options account the Options one (no switch);
// with the options module switched off an Options account shows "Options trading isn't available".
// Like the web's mobile terminal (dir="ltr") the terminal keeps its left-to-right layout in Arabic, Urdu and Persian:
// bid / ask, Sell / Buy and the chart keep their places, only the words are translated.
import 'dart:async';

import 'package:flutter/cupertino.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../core/api/api_error.dart';
import '../../core/auth/auth_controller.dart';
import '../../core/config/app_config.dart';
import '../../core/notifications/notifications.dart';
import '../../core/realtime/socket.dart';
import '../../core/theme_controller.dart';
import '../../i18n/i18n.dart';
import '../../shell/menus.dart';
import '../../ui/ui.dart';
import 'cfd/account_sheets.dart';
import 'cfd/account_tab.dart';
import 'cfd/alerts.dart';
import 'cfd/chart_tab.dart';
import 'cfd/history_tab.dart';
import 'cfd/order_sheet.dart';
import 'cfd/trade_tab.dart';
import 'cfd/watchlist_tab.dart';
import 'core/market.dart';
import 'core/sessions.dart';
import 'core/terminal_controller.dart';
import 'core/trade_math.dart';
import 'core/workspace.dart';
import 'options/options_terminal.dart';
import 'widgets/kit.dart';

/// The terminal's mode (web useTradeMode): cfd | options. Not a choice: an account trades one product, so the mode is
/// the `product` of the account on screen (CFD while none is open, and from older servers that send none).
final tradeModeProvider = Provider<String>((ref) => ref.watch(tradeSessionsProvider.select((s) => s.current?.account?.product ?? 'cfd')));

/// The CFD bottom-bar tab: watch | chart | trade | history | account.
class CfdTabController extends Notifier<String> {
  @override
  String build() => 'chart';
  void set(String t) => state = t;
}

final cfdTabProvider = NotifierProvider<CfdTabController, String>(CfdTabController.new);

class TerminalScreen extends ConsumerStatefulWidget {
  const TerminalScreen({super.key, this.login, this.symbol, this.side, this.mode});

  /// The account the Trade button was pressed on (null: the last one, else the default account).
  final String? login;

  /// `/trader?symbol=EURUSD`: open that market's chart (Markets, the Client Area's Trade buttons on a market); a CFD
  /// market, so an Options account moves to the client's CFD account, if any.
  final String? symbol;

  /// `&side=buy|sell`: then the order sheet with that side, once the account is open.
  final String? side;

  /// `?mode=options|cfd` (the Options intro page): the product wanted. It never forces the mode (the account's product
  /// decides): an account of the other product moves to the client's account of this one, if any.
  final String? mode;

  /// The route's query (`/trader?login=&symbol=&side=&mode=`).
  static TerminalScreen fromQuery(Map<String, String> q, {Key? key}) =>
      TerminalScreen(key: key, login: q['login'], symbol: q['symbol']?.toUpperCase(), side: q['side'], mode: q['mode']);

  @override
  ConsumerState<TerminalScreen> createState() => _TerminalScreenState();
}

class _TerminalScreenState extends ConsumerState<TerminalScreen> with WidgetsBindingObserver {
  KBannerController? _banners;
  final List<ProviderSubscription<Object?>> _pendingOrder = [];

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    Future.microtask(() {
      if (mounted) unawaited(_open(start: true));
    });
  }

  /// Opens the route's account (`start`: the terminal opening, `activate`: `?login=` changed), then follows its
  /// symbol / side / mode (`route`).
  Future<void> _open({bool start = false, bool activate = false, bool route = true}) async {
    final symbol = widget.symbol;
    if (route && symbol != null && symbol.isNotEmpty) {
      ref.read(workspaceProvider.notifier).update((w) => w.copyWith(symbol: symbol));
      ref.read(cfdTabProvider.notifier).set('chart');
    }
    final viewer = ref.read(authProvider.select((s) => s is AuthSignedIn && s.me.viewer != null));
    if (!viewer) {
      final sessions = ref.read(tradeSessionsProvider.notifier);
      // `?mode=` or a CFD market on an account of the other product: the client's account of that product
      final want = linkProduct(mode: widget.mode, symbol: symbol, side: widget.side);
      ProductLink? link;
      if (start) {
        link = await sessions.start(preferred: widget.login, product: want);
      } else {
        if (activate) await sessions.activate(widget.login!);
        if (want != null) link = await sessions.followProduct(want);
      }
      if (!mounted) return;
      if (link != null) _linkNote(want!, link);
    }
    final side = widget.side;
    if (route && symbol != null && symbol.isNotEmpty && (side == 'buy' || side == 'sell')) _orderWhenReady(symbol, side!);
  }

  /// Which account a link for the other product opened (web Shell note): the client's account of `want`, or none.
  void _linkNote(String want, ProductLink link) {
    final t = ref.read(tProvider);
    final notes = ref.read(notificationsProvider.notifier);
    final switched = link.switched;
    if (switched != null) {
      notes.toast(
        NotificationKind.info,
        t(want == 'options' ? 'accounts.product.switchedOptions' : 'accounts.product.switchedCfd', {'login': switched}),
        keep: false,
      );
    } else if (link.missing) {
      // no Options account: the Client Area opens one; no CFD account: this one trades options only
      notes.toast(NotificationKind.info, t(want == 'options' ? 'accounts.product.noOptionsAccount' : 'accounts.product.optionsOnly'), keep: false);
    }
  }

  /// Opens the order sheet once the account is open and the market is known (and tradable on it). An Options account
  /// has no CFD order (the link's note said so).
  void _orderWhenReady(String symbol, String side) {
    _stopWaiting();
    void check() {
      final ready = ref.read(terminalProvider).synced && ref.read(symbolBookProvider)[symbol] != null;
      if (!ready || !mounted) return;
      _stopWaiting();
      final st = ref.read(terminalProvider);
      if (st.readOnly || ref.read(tradeModeProvider) != 'cfd' || !ref.read(symbolBookProvider).isVisible(symbol, live: st.account?.live ?? true)) return;
      unawaited(showOrderSheet(context, symbol: symbol, side: side));
    }

    _pendingOrder
      ..add(ref.listenManual<Object?>(terminalProvider.select((s) => s.synced), (_, _) => check()))
      ..add(ref.listenManual<Object?>(symbolBookProvider.select((b) => b[symbol] != null), (_, _) => check()));
    check();
  }

  void _stopWaiting() {
    for (final s in _pendingOrder) {
      s.close();
    }
    _pendingOrder.clear();
  }

  @override
  void didUpdateWidget(TerminalScreen old) {
    super.didUpdateWidget(old);
    final login = widget.login != null && widget.login != old.login;
    final route = widget.symbol != old.symbol || widget.side != old.side || widget.mode != old.mode;
    if (login || route) unawaited(_open(activate: login, route: route));
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      ref.read(marketFeedProvider).resume();
      ref.read(terminalProvider.notifier).resume();
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _stopWaiting();
    _banners?.theme = null;
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final mode = ref.watch(traderThemeModeProvider);
    final brand = ref.watch(configProvider.select((c) => c.brand));
    final platform = MediaQuery.platformBrightnessOf(context);
    final b = mode == ThemeMode.system ? platform : (mode == ThemeMode.dark ? Brightness.dark : Brightness.light);
    final theme = KTheme.trader(b, brand: brand);
    // engine banners take the terminal's look while it is open
    final banners = ref.read(bannerProvider);
    banners.theme = theme;
    _banners = banners;
    return Theme(
      data: theme,
      child: AnnotatedRegion(value: KTheme.overlay(b), child: const _Terminal()),
    );
  }
}

class _Terminal extends ConsumerWidget {
  const _Terminal();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final k = context.k;
    final mode = ref.watch(tradeModeProvider);
    // keeps the market feed, the symbols and the account stream alive while the terminal is open
    ref.watch(marketFeedProvider);
    ref.watch(symbolsProvider);
    ref.watch(terminalProvider.select((s) => s.login));
    return Scaffold(
      backgroundColor: k.bg,
      resizeToAvoidBottomInset: false,
      body: Directionality(
        textDirection: TextDirection.ltr,
        child: Column(
          children: [
            const _Header(),
            Expanded(child: mode == 'options' ? const _OptionsBody() : const _CfdBody()),
          ],
        ),
      ),
    );
  }
}

/* ---------------- header ---------------- */

class _Header extends ConsumerWidget {
  const _Header();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = context.t;
    final k = context.k;
    final unread = ref.watch(notificationsProvider.select((s) => s.unread));
    final rtl = Directionality.of(context) == TextDirection.rtl;
    return KFrosted(
      color: k.bar,
      border: Border(bottom: BorderSide(color: k.line, width: 0.6)),
      child: SafeArea(
        bottom: false,
        child: SizedBox(
          height: 40,
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 2),
            child: Row(
              children: [
                KIconButton(
                  icon: rtl ? LucideIcons.chevronRight : LucideIcons.chevronLeft,
                  size: 34,
                  semanticLabel: t('common.back'),
                  onPressed: () => context.canPop() ? context.pop() : context.go('/'),
                ),
                const Expanded(child: _AccountPill()),
                // the account's figures (equity, floating P&L, margin …) open as a sheet from this arrow, beside the
                // bell (founder decision 2026-11-10); its colour hints at the floating P&L
                const _FiguresArrow(),
                KIconButton(
                  icon: LucideIcons.bell,
                  size: 34,
                  badge: unread,
                  semanticLabel: t('dashboard.notifications.title'),
                  onPressed: () => showBellSheet(context),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// The account on screen, on one line (founder decision 2026-11-10: the boxed two-line pill took too much of the
/// phone): login, Live / Demo (and Options, read-only, the stream warning when they apply), then the equity and the
/// floating P&L at the end. Tap: the account switcher.
class _AccountPill extends ConsumerWidget {
  const _AccountPill();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = context.t;
    final k = context.k;
    final st = ref.watch(terminalProvider);
    final sessions = ref.watch(tradeSessionsProvider);
    final a = st.account ?? sessions.current?.account;
    final login = a?.login ?? sessions.active ?? sessions.busyLogin;
    // the account's nickname when the client gave it one, else the login (founder decision 2026-11-10)
    final nick = a != null && a.name.trim().isNotEmpty ? a.name.trim() : null;
    final streamDown = st.synced && (st.stream == SocketStatus.reconnecting || st.stream == SocketStatus.connecting);
    return KPressable(
      minSize: 36,
      semanticLabel: t('trader.account.switch'),
      onTap: () => showAccountSwitcher(context),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 4),
        child: Row(
          children: [
            Flexible(
              child: Text(
                nick ?? login ?? t('shell.aetherismarketsTrader'),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: nick != null || login == null ? context.text.label.copyWith(fontWeight: FontWeight.w600) : context.text.mono(13, weight: FontWeight.w600),
              ),
            ),
            if (a != null) ...[
              const SizedBox(width: 5),
              // Real in green (founder decision 2026-11-10), Demo in gold
              TBadge(t.dyn('trader.accountType.${a.type}', fallback: a.type), tone: a.live ? TBadgeTone.up : TBadgeTone.gold),
              // CFD is the default product; only another one is worth a tag
              if (a.product != 'cfd') ProductTag(a.product, gap: 3),
            ],
            if (st.readOnly) ...[const SizedBox(width: 3), TBadge(t('trader.badge.readOnly'), tone: TBadgeTone.warn)],
            if (streamDown) ...[
              const SizedBox(width: 4),
              Container(
                width: 6,
                height: 6,
                decoration: BoxDecoration(color: k.warn, shape: BoxShape.circle),
              ),
            ],
            const Spacer(),
            Icon(LucideIcons.chevronsUpDown, size: 13, color: k.fg3),
          ],
        ),
      ),
    );
  }
}

class _FiguresArrow extends ConsumerWidget {
  const _FiguresArrow();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = context.t;
    final k = context.k;
    final has = ref.watch(terminalProvider.select((s) => s.account != null));
    final floating = ref.watch(terminalProvider.select((s) => s.metrics.floating));
    if (!has) return const SizedBox.shrink();
    final colour = floating > 0.004 ? k.up : (floating < -0.004 ? k.down : k.fg2);
    return KPressable(
      minSize: 36,
      semanticLabel: t('desk.ah.equity'),
      onTap: () => showAccountFigures(context),
      child: Container(
        width: 26,
        height: 26,
        margin: const EdgeInsets.symmetric(horizontal: 2),
        decoration: BoxDecoration(color: k.surface2, shape: BoxShape.circle, border: Border.all(color: k.line)),
        child: Icon(LucideIcons.chevronDown, size: 15, color: colour),
      ),
    );
  }
}

/// The account's figures as a sheet (web: the header block's equity and floating P&L, plus the Account tab's margin
/// rows): balance, credit, equity, floating P&L, margin, free margin and margin level, live while open.
Future<void> showAccountFigures(BuildContext context) => showKSheet<void>(context, builder: (_) => const _AccountFiguresSheet());

class _AccountFiguresSheet extends ConsumerWidget {
  const _AccountFiguresSheet();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = context.t;
    final k = context.k;
    final st = ref.watch(terminalProvider);
    final a = st.account;
    final m = st.metrics;
    if (a == null) return const SizedBox.shrink();
    final cent = a.cent;
    final nick = a.name.trim();
    final floatingColor = m.floating > 0.004 ? k.up : (m.floating < -0.004 ? k.down : k.fg3);
    final levelColor = m.margin <= 0 ? k.fg3 : (m.level < 100 ? k.down : (m.level < 200 ? k.warn : k.up));
    Widget money(double v, {bool signed = false, Color? color}) =>
        Text('${accMoney(cent, v, signed: signed)} ${accCcy(cent)}', style: context.text.mono(13.5, weight: FontWeight.w600, color: color ?? k.fg));
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 4, 16, 16),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(nick.isNotEmpty ? nick : a.login, maxLines: 1, overflow: TextOverflow.ellipsis, style: context.text.headline),
                    Text(
                      '${nick.isNotEmpty ? '${a.login} · ' : ''}${a.group} · ${a.mode} · ${t.dyn('trader.accountType.${a.type}', fallback: a.type)}',
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: context.text.caption.copyWith(color: k.fg3, fontWeight: FontWeight.w400),
                    ),
                  ],
                ),
              ),
              Column(
                crossAxisAlignment: CrossAxisAlignment.end,
                children: [
                  Text(accMoney(cent, m.equity), style: context.text.moneyL.copyWith(fontSize: 22)),
                  Text(accMoney(cent, m.floating, signed: true), style: context.text.mono(12.5, weight: FontWeight.w600, color: floatingColor)),
                ],
              ),
            ],
          ),
          const SizedBox(height: 14),
          KListSection(
            margin: EdgeInsets.zero,
            children: [
              KListRow(title: t('desk.ah.balance'), trailing: money(m.balance)),
              if (m.credit.abs() > 0.004) KListRow(title: t('desk.ah.credit'), trailing: money(m.credit)),
              KListRow(title: t('desk.ah.equity'), trailing: money(m.equity)),
              KListRow(title: t('desk.ah.pnl'), trailing: money(m.floating, signed: true, color: floatingColor)),
              KListRow(title: t('desk.ah.margin'), trailing: money(m.margin)),
              KListRow(title: t('desk.ah.free'), trailing: money(m.free)),
              KListRow(
                title: t('desk.ah.level'),
                trailing: Text(m.margin <= 0 ? '—' : '${m.level.toStringAsFixed(0)}%', style: context.text.mono(13.5, weight: FontWeight.w600, color: levelColor)),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

/* ---------------- bodies ---------------- */

/// While the account opens, when it can't, or for view-only logins.
class _Gate extends ConsumerWidget {
  const _Gate({required this.child});
  final Widget child;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = context.t;
    final viewer = ref.watch(authProvider.select((s) => s is AuthSignedIn && s.me.viewer != null));
    final s = ref.watch(tradeSessionsProvider);
    if (viewer) {
      return Center(
        child: KEmptyState(icon: LucideIcons.lock, title: t('order.ticket.readOnlyTitle'), text: t('order.toast.readOnlyDesc')),
      );
    }
    if (s.current != null) return child;
    if (s.phase == TradeSessionsPhase.failed) {
      final e = s.error;
      final text = e == null || e.code == 'no_account' || e.code == 'logged_out' ? t('trader.status.noAccount') : localizeTradeLogin(e, t);
      return Center(
        child: KEmptyState(
          icon: LucideIcons.candlestickChart,
          title: t('trader.toast.serverUnavailable'),
          text: text,
          action: Wrap(
            spacing: 8,
            runSpacing: 8,
            alignment: WrapAlignment.center,
            children: [
              KButton(
                label: t('common.retry'),
                size: KButtonSize.sm,
                variant: KButtonVariant.surface,
                onPressed: () => ref.read(tradeSessionsProvider.notifier).retry(),
              ),
              KButton(label: t('trader.guest.logInToTrade'), size: KButtonSize.sm, onPressed: () => showAddAccountSheet(context)),
            ],
          ),
        ),
      );
    }
    // Opening the account: the web's Splash (brand mark, "AetherisMarkets Trader", the connecting line), with the real logo
    final k = context.k;
    final cfg = ref.watch(configProvider);
    return Center(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          KBrandAvatar(size: 64, letter: cfg.tenantDefault ? null : cfg.tenantName.characters.first.toUpperCase()),
          const SizedBox(height: 18),
          Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              if (cfg.tenantDefault) KLogo(height: 19, color: k.fg) else Text(cfg.tenantName, style: context.text.headline.copyWith(color: k.fg)),
              const SizedBox(width: 7),
              Text(
                'Trader',
                style: context.text.headline.copyWith(color: k.fg2, fontWeight: FontWeight.w400),
              ),
            ],
          ),
          const SizedBox(height: 16),
          Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              CupertinoActivityIndicator(radius: 7, color: k.ember),
              const SizedBox(width: 8),
              Text(
                t('trader.splash.connecting', {'server': s.busyLogin != null ? '#${s.busyLogin}' : 'AetherisMarkets'}),
                style: context.text.footnote.copyWith(color: k.fg3, fontFamily: KFonts.mono),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

class _OptionsBody extends ConsumerWidget {
  const _OptionsBody();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    // FX Options switched off by the broker while an Options account is open: a plain state with the way to the
    // accounts (pick a CFD one) instead of the options screens and their 403 module_disabled
    if (!ref.watch(configProvider.select((c) => c.moduleOn('options')))) {
      final t = context.t;
      return Center(
        child: KEmptyState(
          icon: LucideIcons.chartSpline,
          title: t('features.options.offTitle'),
          text: t('features.options.offText'),
          action: KButton(label: t('trader.account.switch'), size: KButtonSize.sm, onPressed: () => context.go('/accounts')),
        ),
      );
    }
    return const _Gate(child: OptionsTerminal());
  }
}

class _CfdBody extends ConsumerStatefulWidget {
  const _CfdBody();

  @override
  ConsumerState<_CfdBody> createState() => _CfdBodyState();
}

class _CfdBodyState extends ConsumerState<_CfdBody> {
  bool _chartBuilt = false;

  @override
  Widget build(BuildContext context) {
    final t = context.t;
    final k = context.k;
    final tab = ref.watch(cfdTabProvider);
    final positions = ref.watch(terminalProvider.select((s) => s.positions.length));
    if (tab == 'chart') _chartBuilt = true;
    final tabs = [
      ('watch', LucideIcons.list, t('trader.mobile.tab.watch')),
      ('chart', LucideIcons.candlestickChart, t('trader.mobile.tab.chart')),
      ('trade', LucideIcons.chartNoAxesColumn, t('trader.mobile.tab.trade')),
      ('history', LucideIcons.history, t('trader.mobile.tab.history')),
      ('account', LucideIcons.userRound, t('trader.mobile.tab.account')),
    ];
    final mq = MediaQuery.of(context);
    return Column(
      children: [
        Expanded(
          child: _Gate(
            child: Stack(
              children: [
                // the chart stays alive between tabs (its WebView and history); the other tabs mount when shown, so
                // only rows on screen ask the market feed for live prices
                if (_chartBuilt)
                  Offstage(
                    offstage: tab != 'chart',
                    child: TickerMode(enabled: tab == 'chart', child: const ChartTab()),
                  ),
                if (tab == 'watch') const WatchlistTab(),
                if (tab == 'trade') const TradeTab(),
                if (tab == 'history') const HistoryTab(),
                if (tab == 'account') const AccountTab(),
                const AlertsWatcher(),
                const MarketWants(),
              ],
            ),
          ),
        ),
        KFrosted(
          color: k.bar,
          border: Border(top: BorderSide(color: k.line, width: 0.6)),
          child: Padding(
            padding: EdgeInsets.only(bottom: mq.padding.bottom),
            child: SizedBox(
              height: 54,
              child: Row(
                children: [
                  for (final x in tabs)
                    Expanded(
                      child: GestureDetector(
                        behavior: HitTestBehavior.opaque,
                        onTap: () {
                          if (x.$1 == tab) return;
                          KHaptics.selection();
                          ref.read(cfdTabProvider.notifier).set(x.$1);
                        },
                        child: Semantics(
                          selected: x.$1 == tab,
                          button: true,
                          label: x.$3,
                          child: Stack(
                            alignment: Alignment.center,
                            children: [
                              if (x.$1 == tab)
                                Positioned(
                                  top: 0,
                                  left: 18,
                                  right: 18,
                                  child: Container(
                                    height: 2,
                                    decoration: BoxDecoration(color: k.ember, borderRadius: BorderRadius.circular(1)),
                                  ),
                                ),
                              Column(
                                mainAxisAlignment: MainAxisAlignment.center,
                                children: [
                                  Icon(x.$2, size: 19, color: x.$1 == tab ? k.ember : k.fg3),
                                  const SizedBox(height: 3),
                                  Text(
                                    x.$3,
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: context.text.micro.copyWith(color: x.$1 == tab ? k.ember : k.fg3, fontWeight: FontWeight.w500),
                                  ),
                                ],
                              ),
                              if (x.$1 == 'trade' && positions > 0)
                                Positioned(
                                  top: 5,
                                  right: 14,
                                  child: Container(
                                    constraints: const BoxConstraints(minWidth: 15),
                                    height: 15,
                                    padding: const EdgeInsets.symmetric(horizontal: 4),
                                    alignment: Alignment.center,
                                    decoration: BoxDecoration(color: k.ember, borderRadius: BorderRadius.circular(8)),
                                    child: Text(
                                      '$positions',
                                      style: context.text.mono(9, weight: FontWeight.w600, color: Colors.white),
                                    ),
                                  ),
                                ),
                            ],
                          ),
                        ),
                      ),
                    ),
                ],
              ),
            ),
          ),
        ),
      ],
    );
  }
}

/// What the terminal wants streamed live besides the rows on screen (web priceFeed().want): the account's positions
/// and orders, the favourites, the chart, the alerts. Also points the feed at the account's spread group and gives it
/// the instrument list (the passive subscription).
class MarketWants extends ConsumerStatefulWidget {
  const MarketWants({super.key});

  @override
  ConsumerState<MarketWants> createState() => _MarketWantsState();
}

class _MarketWantsState extends ConsumerState<MarketWants> {
  @override
  Widget build(BuildContext context) {
    final feed = ref.watch(marketFeedProvider);
    final book = ref.watch(symbolBookProvider);
    final group = ref.watch(terminalProvider.select((s) => s.account?.spreadGroup));
    // a stable key (not a new set per equity frame), so this only re-runs when the symbols change
    final posKey = ref.watch(
      terminalProvider.select((s) => ({for (final p in s.positions) p.symbol, for (final o in s.orders) o.symbol}.toList()..sort()).join(',')),
    );
    final pos = posKey.isEmpty ? const <String>[] : posKey.split(',');
    final ws = ref.watch(workspaceProvider);
    if (book.all.isNotEmpty) {
      feed.symbols = book.all.keys.toList();
      if (group != null) feed.setGroup(group);
      feed.start();
    }
    feed.want('account', pos);
    feed.want('favourites', ws.favourites);
    feed.want('chart', [ws.symbol]);
    feed.want('alerts', {for (final a in ws.alerts.where((a) => a.active)) a.symbol});
    return const SizedBox.shrink();
  }
}

/// Login errors in the reader's language (web loginError).
String localizeTradeLogin(ApiException e, T t) => switch (e.code) {
  'invalid_credentials' => t('trader.login.error.invalid'),
  'locked' => t('trader.login.error.locked'),
  'rate_limited' => t('trader.login.error.rateLimited'),
  'unavailable' || 'network' => t('trader.login.error.unavailable'),
  'wrong_server' || 'validation' => e.message,
  _ =>
    e.status == 403
        ? (e.message.isNotEmpty ? e.message : t('trader.login.error.forbidden'))
        : (e.message.isNotEmpty ? e.message : t('trader.login.error.failed')),
};
