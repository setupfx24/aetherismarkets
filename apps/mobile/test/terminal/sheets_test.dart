// The order sheet (web order form), the position sheet (web PositionDialog) and the pending order's row and sheet on
// the preview trade server, with fixed quotes and the trade actions recorded instead of sent.
import 'package:aetherismarkets/features/terminal/cfd/order_sheet.dart';
import 'package:aetherismarkets/features/terminal/cfd/position_sheet.dart';
import 'package:aetherismarkets/features/terminal/cfd/trade_tab.dart';
import 'package:aetherismarkets/features/terminal/core/market.dart';
import 'package:aetherismarkets/features/terminal/core/models.dart';
import 'package:aetherismarkets/features/terminal/core/order.dart';
import 'package:aetherismarkets/features/terminal/core/sessions.dart';
import 'package:aetherismarkets/features/terminal/core/terminal_controller.dart';
import 'package:aetherismarkets/features/terminal/core/trade_actions.dart';
import 'package:aetherismarkets/i18n/i18n.dart';
import 'package:aetherismarkets/ui/ui.dart';
import 'package:flutter/cupertino.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

import 'harness.dart';

/// Records what the sheets ask for.
class RecordingActions extends TradeActions {
  RecordingActions(super.ref);
  final List<OrderRequest> orders = [];
  final List<(String, double?)> closes = [];
  final List<Map<String, Object?>> modifies = [];

  @override
  Future<bool> placeOrder(OrderRequest o) async {
    orders.add(o);
    return true;
  }

  @override
  Future<bool> closePosition(String ticket, {double? volume}) async {
    closes.add((ticket, volume));
    return true;
  }

  @override
  Future<bool> modifyPosition(
    String ticket, {
    double? sl,
    double? tp,
    bool clearSl = false,
    bool clearTp = false,
    int? trailingPoints,
    bool setTrailing = false,
  }) async {
    modifies.add({'ticket': ticket, 'sl': sl, 'tp': tp, 'clearSl': clearSl, 'clearTp': clearTp, 'trailing': trailingPoints});
    return true;
  }
}

void main() {
  late Harness h;
  late RecordingActions actions;

  Future<void> boot(WidgetTester tester) async {
    await loadFonts();
    tester.view.physicalSize = const Size(412, 915);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.runAsync(() async {
      h = await Harness.create(
        extra: [
          marketFeedProvider.overrideWith(
            (ref) => FixedFeed({'BTCUSD': q('BTCUSD', 63400, 63418), 'XAUUSD': q('XAUUSD', 2654.30, 2654.48), 'EURUSD': q('EURUSD', 1.0845, 1.0846)}),
          ),
          tradeActionsProvider.overrideWith((ref) => actions = RecordingActions(ref)),
        ],
      );
      h.container.listen(terminalProvider, (_, _) {});
      await h.container.read(tradeSessionsProvider.notifier).start(preferred: '10042817');
      await h.container.read(symbolsProvider.future);
      await until(() => h.container.read(terminalProvider).synced);
    });
    h.container.read(tradeActionsProvider);
  }

  Future<void> show(WidgetTester tester, Widget child) async {
    final t = h.container.read(tProvider);
    await tester.pumpWidget(
      UncontrolledProviderScope(
        container: h.container,
        child: MaterialApp(
          theme: KTheme.trader(Brightness.dark),
          home: I18nScope(
            t: t,
            child: Scaffold(body: child),
          ),
        ),
      ),
    );
    await tester.pump(const Duration(milliseconds: 50));
  }

  Future<void> done(WidgetTester tester) async {
    await tester.pumpWidget(const SizedBox.shrink());
    await tester.runAsync(() async => h.container.dispose());
  }

  testWidgets('order sheet: pick a side, the button names the trade, SL by pips, pending needs a price', (tester) async {
    await boot(tester);
    await show(tester, const OrderForm(symbol: 'BTCUSD'));
    expect(find.text('Choose Sell or Buy'), findsOneWidget);

    await tester.tap(find.text('Buy').first);
    await tester.pump();
    expect(find.text('Buy 0.50 lot BTCUSD at market'), findsOneWidget);

    // stop loss on: a starting distance in pips, shown as money at risk
    await tester.tap(find.byType(CupertinoSwitch).first);
    await tester.pump();
    expect(find.textContaining('Risk -'), findsOneWidget);

    await tester.tap(find.text('Buy 0.50 lot BTCUSD at market'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 100));
    expect(actions.orders, hasLength(1));
    final o = actions.orders.single;
    expect(o.side, 'buy');
    expect(o.type, 'market');
    expect(o.volume, 0.5);
    expect(o.sl, isNotNull);
    expect(o.sl!, lessThan(63418));
    expect(o.tp, isNull);
    await done(tester);
  });

  testWidgets('order sheet: the stop loss price is the pips away from the entry', (tester) async {
    await boot(tester);
    await show(tester, const OrderForm(symbol: 'XAUUSD', side: 'buy'));
    await tester.tap(find.byType(CupertinoSwitch).first);
    await tester.pump();
    // ask 2654.48, 10 pips of 0.10 under it, 50.00 USD at risk on 0.50 lot (the web's default volume)
    expect(find.textContaining('2653.48'), findsOneWidget);
    expect(find.text('Risk -50.00'), findsOneWidget);
    await done(tester);
  });

  testWidgets('order sheet: a limit order asks for its price first', (tester) async {
    await boot(tester);
    await show(tester, const OrderForm(symbol: 'BTCUSD', side: 'sell', type: 'limit'));
    expect(find.text('Enter the order price'), findsOneWidget);
    expect(find.text('Order price'), findsOneWidget);
    expect(find.text('Expires'), findsOneWidget);
    await done(tester);
  });

  testWidgets('a pending order shows which way the market has to move to reach it, in the row and in its sheet', (tester) async {
    await boot(tester);
    TOrder pending(String side, String type, double price, {String? reach}) => TOrder.fromJson({
      'ticket': 91,
      'symbol': 'XAUUSD',
      'side': side,
      'type': type,
      'volume': 0.3,
      'price': price,
      'reach': ?reach,
      'expiry': 'GTC',
      'placedAt': '2026-11-16T09:00:00Z',
    });

    // the ask is 2654.48 and a pip of gold is 0.10: a buy limit above it waits for the price to rise to it, which the
    // engine takes now, and one below it waits for a fall
    await show(tester, PendingRow(order: pending('buy', 'limit', 2680, reach: 'rise')));
    expect(find.textContaining('0.30 at 2680.00 · ▲ 255.2 pips · GTC', findRichText: true), findsOneWidget);

    await show(tester, PendingRow(order: pending('buy', 'limit', 2600, reach: 'fall')));
    expect(find.textContaining('▼ 544.8 pips', findRichText: true), findsOneWidget);

    // the sheet of the account's own pending order (a buy limit under the market: it waits for a fall)
    final o = h.container.read(terminalProvider).orders.firstWhere((x) => x.symbol == 'XAUUSD');
    expect(o.reach, 'fall');
    await show(tester, PendingForm(ticket: o.ticket));
    expect(find.text('Price'), findsOneWidget);
    expect(find.textContaining('▼ Waiting for the market to fall to 2628.50 · 259.8 pips', findRichText: true), findsOneWidget);
    await done(tester);
  });

  testWidgets('position sheet: close part of it, nudge the stop loss, breakeven, modify', (tester) async {
    await boot(tester);
    final p = h.container.read(terminalProvider).positions.firstWhere((x) => x.symbol == 'XAUUSD');
    await show(tester, PositionForm(ticket: p.ticket));
    expect(find.text('Floating profit'), findsOneWidget);

    await tester.tap(find.text('50%'));
    await tester.pump();
    final closeLabel = find.textContaining('Close #${p.ticket} buy 0.25 XAUUSD');
    expect(closeLabel, findsOneWidget);
    await tester.tap(closeLabel);
    await tester.pump(const Duration(milliseconds: 100));
    expect(actions.closes.single, (p.ticket, 0.25));

    // 10 pips under the bid (a buy's stop loss is below the price)
    await tester.tap(find.text('10p').first);
    await tester.pump();
    await tester.tap(find.text('Modify').last);
    await tester.pump(const Duration(milliseconds: 100));
    expect(actions.modifies.last['sl'], closeTo(2654.30 - 10 * 0.1, 1e-9));

    await tester.tap(find.textContaining('Move SL to breakeven'));
    await tester.pump();
    await tester.tap(find.text('Modify').last);
    await tester.pump(const Duration(milliseconds: 100));
    expect(actions.modifies.last['sl'], p.openPrice);
    await done(tester);
  });
}
