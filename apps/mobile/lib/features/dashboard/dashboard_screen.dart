// Dashboard › Overview, on real data. Port of the web's phone layout (apps/crm/components/dashboard/live-dashboard.tsx
// in OverviewLayout's phone order, max-md:order-*):
//   0 hero carousel (brand banners, featured events / posts) and the targeted banner (growth, placement "dashboard")
//   1 header (Overview + greeting + Verified), then Ask AetherisMarkets AI (the pill; not for view-only / read-only sessions)
//   3 the wallet balance card (the equity, today's P&L and rewards cards were dropped on 2026-11-10)
//   4 your accounts (carousel, details, Trade / Fund or Refill / ⋯)
//   5 quick actions
//   6 statistics (equity / P&L curve)
//   7 notifications (prompts + latest)
//   then Events & updates (events and brand posts), Markets (movers, calendar, news) and More for you (your account,
//   market clock, support).
// Left out on purpose (founder decision 2026-11-10, the app only): the web's total-balance panel with Deposit /
// Withdraw / Transfer (the KPI cards and the Wallet tab carry those), the activity tabs (History / Funding / Linked),
// the Getting started checklist, the market heatmap, the world news map and the AetherisMarkets Trader banner (Quick actions
// opens the Trader). The web dashboard keeps all of them.
// Whatever belongs to a module the broker switched off (wallet, rewards, copy trading, IB, news, calendar, support, AI
// assistant) is left out, its data isn't loaded (shell/nav.dart pageOn, apps/crm/lib/modules.ts).
import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../core/auth/auth_controller.dart';
import '../../core/config/app_config.dart';
import '../../core/format/format.dart';
import '../../core/models/account.dart';
import '../../core/models/user.dart';
import '../../core/models/wallet.dart';
import '../../core/notifications/notifications.dart';
import '../../core/prefs.dart';
import '../../data/client_data.dart';
import '../../i18n/i18n.dart';
import '../../shell/nav.dart';
import '../../ui/ui.dart';
import '../accounts/account_actions.dart';
import '../rewards/widgets/bonus_steps.dart';
import '../updates/updates_api.dart';
import '../wallet/widgets/turnover.dart';
import 'dashboard_data.dart';
import 'dashboard_hero.dart';
import 'widgets/accounts_panel.dart';
import 'widgets/balance_panel.dart';
import 'widgets/markets_cards.dart';
import 'widgets/more_cards.dart';
import 'widgets/notifications_panel.dart';
import 'widgets/statistic_card.dart';

/// Whether balances are hidden (the dashboard's eye), remembered on the device.
class HideBalances extends Notifier<bool> {
  @override
  bool build() => ref.read(prefsProvider).hideBalances;
  void toggle() {
    state = !state;
    unawaited(ref.read(prefsProvider).setHideBalances(state));
  }
}

final hideBalancesProvider = NotifierProvider<HideBalances, bool>(HideBalances.new);

/// The "Verify your identity" step from the real KYC status (web kycStep).
({String state, String text}) kycStep(SessionUser me, T t) {
  if (me.kycStatus == KycStatus.verified) return (state: 'done', text: t('dashboard.steps.kyc.verified'));
  switch (me.kycCaseStatus) {
    case 'more_info':
      return (state: 'todo', text: t('dashboard.steps.kyc.moreInfo'));
    case 'submitted':
    case 'in_review':
      return (state: 'review', text: t('dashboard.steps.kyc.review'));
    case 'draft':
      return (state: 'todo', text: t('dashboard.steps.kyc.draft'));
    case 'rejected':
      return (state: 'rejected', text: t('dashboard.steps.kyc.rejected'));
  }
  if (me.kycStatus == KycStatus.pending) return (state: 'review', text: t('dashboard.steps.kyc.review'));
  if (me.kycStatus == KycStatus.rejected) return (state: 'rejected', text: t('dashboard.steps.kyc.rejected'));
  return (state: 'todo', text: t('dashboard.steps.kyc.todo'));
}

/// A step of "Getting started" (web Step).
typedef DashStep = ({String key, IconData icon, String title, String text, String state, String? href});

/// "Fund your wallet" from the real wallet (web walletStep).
DashStep walletStep(WalletOverview? o, T t) {
  final total = o?.usdt.total ?? 0;
  final title = t('wallet.onboarding.title');
  if (total > 0) {
    return (
      key: 'wallet',
      icon: LucideIcons.wallet,
      title: title,
      text: t('wallet.onboarding.done', {'amount': Fmt.amount(total)}),
      state: 'done',
      href: '/wallet/transfer',
    );
  }
  if (o != null && o.pendingDeposits.isNotEmpty) {
    return (key: 'wallet', icon: LucideIcons.wallet, title: title, text: t('wallet.onboarding.review'), state: 'review', href: '/wallet');
  }
  return (key: 'wallet', icon: LucideIcons.wallet, title: title, text: t('wallet.onboarding.todo'), state: 'todo', href: '/wallet/deposit');
}

/// Every step driven by the real client record (web steps()).
List<DashStep> dashboardSteps(SessionUser me, List<EngineAccount>? accounts, WalletOverview? wallet, T t, LocaleFormat f) {
  final live = accounts?.where((a) => a.live).length ?? 0;
  final demo = accounts?.where((a) => !a.live).length ?? 0;
  final opened = live + demo > 0;
  final kyc = kycStep(me, t);
  return [
    (
      key: 'account',
      icon: LucideIcons.userRound,
      title: t('dashboard.steps.account.title'),
      text: t('dashboard.steps.account.text', {'date': f.date(me.createdAt)}),
      state: 'done',
      href: null,
    ),
    (
      key: 'email',
      icon: LucideIcons.mail,
      title: t('dashboard.steps.email.title'),
      text: me.emailVerified ? t('dashboard.steps.email.verified', {'email': me.email}) : t('dashboard.steps.email.confirm', {'email': me.email}),
      state: me.emailVerified ? 'done' : 'todo',
      href: null,
    ),
    (key: 'kyc', icon: LucideIcons.idCard, title: t('dashboard.steps.kyc.title'), text: kyc.text, state: kyc.state, href: '/profile/verification'),
    (
      key: 'account-open',
      icon: LucideIcons.layers,
      title: t('dashboard.steps.accountOpen.title'),
      text: opened ? t('dashboard.steps.accountOpen.opened', {'live': live, 'demo': demo, 'count': live + demo}) : t('dashboard.steps.accountOpen.todo'),
      state: opened ? 'done' : 'todo',
      href: opened ? '/accounts' : '/accounts/new',
    ),
    walletStep(wallet, t),
  ];
}

String _greeting(DateTime now) => now.hour < 12 ? 'morning' : (now.hour < 18 ? 'afternoon' : 'evening');

/// The sheet's side gutters.
const double _gutter = 20;

/// The greeting as the page title (web: the Overview title + "Good afternoon, Arjun"): the greeting light, the name
/// bold on its own line, the Verified chip beside it. The web's sentence is split at its {name} placeholder so every
/// language keeps its own word order.
class _Greeting extends StatelessWidget {
  const _Greeting({required this.template, required this.name, required this.verified});
  final String template;
  final String name;
  final bool verified;

  @override
  Widget build(BuildContext context) {
    final t = context.t;
    final k = context.k;
    final i = template.indexOf('{name}');
    final before = (i < 0 ? template : template.substring(0, i)).trim();
    final after = i < 0 ? '' : template.substring(i + '{name}'.length).trim();
    final light = context.text.largeTitle.copyWith(fontSize: 30, fontWeight: FontWeight.w300, color: k.fg2, height: 1.15, letterSpacing: -0.5);
    final bold = light.copyWith(fontWeight: FontWeight.w700, color: k.fg);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        if (before.isNotEmpty) Text(before, style: light),
        Wrap(
          spacing: 10,
          runSpacing: 6,
          crossAxisAlignment: WrapCrossAlignment.center,
          children: [
            Text(name, style: bold),
            if (verified) KChip(label: t('common.verified'), tone: KChipTone.up, icon: LucideIcons.badgeCheck, small: true),
          ],
        ),
        if (after.isNotEmpty) Text(after, style: light),
      ],
    );
  }
}

class DashboardScreen extends ConsumerWidget {
  const DashboardScreen({super.key});

  Future<void> _refresh(WidgetRef ref) async {
    final walletOn = pageOn(ref.read(configProvider), '/wallet');
    ref
      ..invalidate(accountsProvider)
      ..invalidate(walletOverviewProvider)
      ..invalidate(walletActivityProvider)
      ..invalidate(walletConfigProvider)
      ..invalidate(rewardsProvider)
      ..invalidate(equityCurveProvider)
      ..invalidate(dashBannersProvider)
      ..invalidate(postsProvider)
      ..invalidate(dashNewsProvider)
      ..invalidate(dashCalendarProvider)
      ..invalidate(dashMapProvider);
    await Future.wait<void>([
      ref.read(accountsProvider.future).then((_) {}, onError: (Object _) {}),
      if (walletOn) ref.read(walletOverviewProvider.future).then((_) {}, onError: (Object _) {}),
      ref.read(notificationsProvider.notifier).load(),
    ]);
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = context.t;
    final k = context.k;
    final me = ref.watch(meProvider);
    if (me == null) return const SizedBox.shrink();
    final readOnly = me.readOnly;
    final hidden = ref.watch(hideBalancesProvider);
    // modules the broker switched off leave no trace: their rows, cards and shortcuts go and the rest closes up
    final config = ref.watch(configProvider);
    bool on(String href) => pageOn(config, href);
    final walletOn = on('/wallet');
    // rewards: the drawer and the More list carry them; the dashboard no longer reads the figure

    final acc = ref.watch(accountsProvider);
    final all = acc.value;
    // archived / closed accounts live on the Accounts page's Archived tab only
    final accounts = all?.where((a) => !a.archived).toList();
    final totals = AccountTotals(accounts ?? const []);
    // the wallet's and the rewards' figures only while they're offered (their API answers 403 module_disabled)
    final wallet = walletOn ? ref.watch(walletOverviewProvider).value : null;
    final walletTotal = wallet?.usdt.total;

    // carousel: live first, then demo, then prop
    final ordered = [...totals.live, ...totals.demo, ...?accounts?.where((a) => a.prop)];

    // prompts: verification, then funding
    final kyc = kycStep(me, t);
    final prompts = <DashboardPrompt>[
      if (!readOnly && kyc.state != 'done')
        DashboardPrompt(
          id: 'kyc-${kyc.state}',
          title: t('dashboard.steps.kyc.title'),
          text: kyc.text,
          icon: LucideIcons.idCard,
          tone: kyc.state == 'rejected' ? KTone.coral : KTone.amber,
          actionLabel: kyc.state == 'review' ? t('common.details') : t('dashboard.home.verifyNow'),
          href: '/profile/verification',
        ),
      if (!readOnly && wallet != null && walletTotal == 0 && wallet.pendingDeposits.isEmpty)
        DashboardPrompt(
          id: 'fund',
          title: t('dashboard.home.fundTitle'),
          text: t('dashboard.home.fundText'),
          icon: LucideIcons.wallet,
          tone: KTone.mint,
          actionLabel: t('dashboard.home.depositNow'),
          href: '/wallet/deposit',
        ),
    ];

    final rtl = Directionality.of(context) == TextDirection.rtl;

    // the module's pages under the sheet's grabber (the shell's sub-nav, in the sheet while the picture shows)
    final subs = moduleOf(navFor(config, me), '/')?.sub ?? const <NavSub>[];
    final hero = dashboardHeroAt('/', config)
        ? KPageHero(
            height: dashboardHeroHeight(MediaQuery.of(context)),
            picture: const DashboardHeroPicture(),
            child: const DashboardHeroCopy(),
            top: subs.length > 1
                ? KPillNav(
                    labels: [for (final s in subs) t(s.labelKey)],
                    icons: [for (final s in subs) s.icon],
                    current: subs.indexOf(activeSub('/', subs) ?? subs.first),
                    onSelect: (i) => context.go(subs[i].href),
                  )
                : null,
          )
        : null;

    return KCardTheme(
      radius: 28,
      border: false,
      padding: const EdgeInsets.all(20),
      shadows: const [BoxShadow(color: Color.fromRGBO(20, 10, 5, 0.06), offset: Offset(0, 10), blurRadius: 30)],
      child: KPageScroll(
        onRefresh: () => _refresh(ref),
        padding: const EdgeInsets.fromLTRB(_gutter, 16, _gutter, 24),
        hero: hero,
        children: [
          // the targeted banners and the brand carousel, Ask AetherisMarkets AI and Events & updates are gone from here
          // (founder decision 2026-11-10); the Updates and Support pages keep their content
          // the banner above promises the cashback; this says what it takes to get it
          // a trading requirement belongs where the client already is, not only on the way out
          const TurnoverPanel(bottom: 16),
          const BonusSteps(on: BonusStepsOn.dashboard),
          const SizedBox(height: 16),
          // 1. header: the greeting as the title, the name in bold; the eye hides every amount on the dashboard
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(
                child: _Greeting(
                  template: t.dyn('dashboard.greeting.${_greeting(DateTime.now())}'),
                  name: me.firstName,
                  verified: me.kycStatus == KycStatus.verified,
                ),
              ),
              KIconButton(
                key: const ValueKey('dashboard-hide-balances'),
                icon: hidden ? LucideIcons.eye : LucideIcons.eyeOff,
                size: 38,
                semanticLabel: hidden ? t('dashboard.home.showBalances') : t('dashboard.home.hideBalances'),
                onPressed: ref.read(hideBalancesProvider.notifier).toggle,
              ),
            ],
          ),
          const SizedBox(height: 24),
          // 3. the wallet balance (founder decision 2026-11-10: the equity, today's P&L and rewards cards are gone from
          // here; the accounts carousel and the Wallet tab carry those figures)
          if (walletOn) ...[
            KKpiCard(
              label: t('dashboard.home.walletBalance'),
              icon: LucideIcons.wallet,
              value: walletTotal == null ? const Text('—') : KMoney(walletTotal, style: context.text.moneyL, hidden: hidden),
              footer: Row(
                children: [
                  const KCoinIcon('usdt', size: 20),
                  const SizedBox(width: 8),
                  Text(
                    'USDT · TRC20 · BEP20',
                    style: context.text.caption.copyWith(color: k.fg3, fontWeight: FontWeight.w600),
                  ),
                ],
              ),
              onTap: () => context.go('/wallet'),
            ),
            const SizedBox(height: 24),
          ],
          // 4. your accounts
          AccountsPanel(
            accounts: accounts == null ? null : ordered.take(8).toList(),
            loading: !acc.hasValue && !acc.hasError,
            failed: acc.hasError,
            onRetry: () => ref.invalidate(accountsProvider),
            hidden: hidden,
            onToggleHidden: ref.read(hideBalancesProvider.notifier).toggle,
            extraCount: (ordered.length - 8).clamp(0, 1 << 20),
            readOnly: readOnly,
            actions: readOnly
                ? null
                : (a) => Row(
                    children: [
                      Expanded(child: TradeButton(account: a, expand: true)),
                      if (a.live ? !a.prop && walletOn : true) const SizedBox(width: 8),
                      if (a.live && !a.prop && walletOn)
                        FundButton(account: a)
                      else if (!a.live)
                        RefillButton(account: a, onDone: () => ref.invalidate(accountsProvider)),
                      const SizedBox(width: 4),
                      AccountMenuButton(account: a, onChanged: () => ref.invalidate(accountsProvider)),
                    ],
                  ),
          ),
          const SizedBox(height: 24),
          // 5. quick actions
          QuickActions(
            items: [
              if (on('/wallet/transfer'))
                (
                  label: t('common.transfer'),
                  icon: rtl ? LucideIcons.arrowRightLeft : LucideIcons.arrowLeftRight,
                  tone: KTone.lavender,
                  onTap: () => context.go('/wallet/transfer'),
                ),
              (label: 'AetherisMarkets Trader', icon: LucideIcons.candlestickChart, tone: KTone.accent, onTap: () => context.push('/trader')),
              if (on('/social')) (label: t('shell.nav.copyTrading'), icon: LucideIcons.copy, tone: KTone.pink, onTap: () => context.go('/social')),
              if (on('/support')) (label: t('shell.nav.support'), icon: LucideIcons.lifeBuoy, tone: KTone.amber, onTap: () => context.go('/support')),
            ],
          ),
          const SizedBox(height: 24),
          // 6. statistics
          const _StatisticSection(),
          const SizedBox(height: 24),
          // 7. notifications
          if (!readOnly) ...[NotificationsPanel(prompts: prompts), const SizedBox(height: 24)],
          // Markets
          const SizedBox(height: 36),
          KSectionTitle(t('dashboard.home.marketsTitle'), large: true),
          const SizedBox(height: 16),
          FeedGuard(title: t('dashboard.movers.title'), minHeight: 320, child: const MoversCard()),
          if (on('/calendar')) ...[const SizedBox(height: 24), const CalendarCard()],
          // the headlines are News
          if (on('/news')) ...[const SizedBox(height: 24), const NewsCard()],
          // More for you
          const SizedBox(height: 36),
          KSectionTitle(t('dashboard.home.moreTitle'), large: true),
          const SizedBox(height: 16),
          const AccountCard(),
          const SizedBox(height: 24),
          const SessionsCard(),
          const SizedBox(height: 24),
          const SupportCard(),
        ],
      ),
    );
  }
}

/// The Statistics card with its own Equity | P&L and range state (web StatisticCard + useCurve(2 × range)).
class _StatisticSection extends ConsumerStatefulWidget {
  const _StatisticSection();

  @override
  ConsumerState<_StatisticSection> createState() => _StatisticSectionState();
}

class _StatisticSectionState extends ConsumerState<_StatisticSection> {
  StatMode _mode = StatMode.equity;
  StatRange _range = StatRange.month;

  @override
  Widget build(BuildContext context) {
    final n = kRangeDays[_range]!;
    final chart = ref.watch(equityCurveProvider(2 * n));
    final curve = chart.value;
    final series = curve != null && curve.length > 1 ? toSeries(curve, n, _mode, _range) : null;
    return StatisticCard(
      mode: _mode,
      onMode: (m) => setState(() => _mode = m),
      range: _range,
      onRange: (r) => setState(() => _range = r),
      points: series?.points ?? (chart.isLoading ? null : const []),
      compare: series?.compare,
      loading: chart.isLoading && !chart.hasValue,
    );
  }
}
