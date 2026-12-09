import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../core/auth/auth_controller.dart';
import '../../core/config/app_config.dart';
import '../../i18n/i18n.dart';
import '../../ui/ui.dart';
import '../common/pickers.dart';

/// The sign-in pages' frame (web AuthSection on phones): the logo with language and theme at the top, the form in the
/// middle (max 460 wide), the risk warning at the bottom, over the pastel washes.
class AuthScaffold extends ConsumerWidget {
  const AuthScaffold({super.key, required this.child});
  final Widget child;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final cfg = ref.watch(configProvider);
    final k = context.k;
    return Scaffold(
      backgroundColor: k.bg,
      resizeToAvoidBottomInset: true,
      body: Stack(
        children: [
          const Positioned.fill(child: KBackdrop()),
          SafeArea(
            child: Column(
              children: [
                Padding(
                  padding: const EdgeInsets.fromLTRB(20, 10, 12, 0),
                  child: Row(
                    children: [
                      if (cfg.tenantDefault) const KLogo(height: 20) else Text(cfg.tenantName, style: context.text.title2),
                      const Spacer(),
                      const LanguageButton(),
                      const SizedBox(width: 4),
                      const ThemeToggleButton(),
                    ],
                  ),
                ),
                Expanded(
                  child: SingleChildScrollView(
                    keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
                    padding: const EdgeInsets.fromLTRB(20, 28, 20, 20),
                    child: Center(
                      child: ConstrainedBox(
                        constraints: const BoxConstraints(maxWidth: 460),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            AnimatedSwitcher(duration: const Duration(milliseconds: 260), switchInCurve: Curves.easeOutCubic, child: child),
                            const SizedBox(height: 28),
                            Text(
                              context.t('common.riskWarning'),
                              style: context.text.caption.copyWith(color: k.fg3, fontWeight: FontWeight.w400, fontSize: 11, height: 1.5),
                            ),
                          ],
                        ),
                      ),
                    ),
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

/// Title + subtitle of an auth step (web h1 text-3xl font-medium + p).
class AuthTitle extends StatelessWidget {
  const AuthTitle({super.key, required this.title, this.subtitle, this.icon});
  final String title;
  final Widget? subtitle;
  final IconData? icon;

  @override
  Widget build(BuildContext context) {
    final k = context.k;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        if (icon != null) ...[
          Container(
            width: 48,
            height: 48,
            decoration: BoxDecoration(
              color: k.emberSoft,
              borderRadius: BorderRadius.circular(16),
              border: Border.all(color: k.ember.withValues(alpha: 0.3)),
            ),
            child: Icon(icon, color: k.ember, size: 24),
          ),
          const SizedBox(height: 18),
        ],
        Text(title, style: context.text.largeTitle.copyWith(fontSize: 30, fontWeight: FontWeight.w500)),
        if (subtitle != null) ...[
          const SizedBox(height: 8),
          DefaultTextStyle.merge(
            style: context.text.body.copyWith(color: k.fg2),
            child: subtitle!,
          ),
        ],
      ],
    );
  }
}

/// The password strength bar (web PasswordStrength): 8+ chars, uppercase, number, symbol.
class PasswordStrength extends StatelessWidget {
  const PasswordStrength(this.value, {super.key});
  final String value;

  static int score(String v) =>
      [v.length >= 8, RegExp(r'[A-Z]').hasMatch(v), RegExp(r'[0-9]').hasMatch(v), RegExp(r'[^A-Za-z0-9]').hasMatch(v)].where((x) => x).length;

  @override
  Widget build(BuildContext context) {
    final t = context.t;
    final k = context.k;
    final s = score(value);
    final labels = [t('auth.strength.tooWeak'), t('auth.strength.weak'), t('auth.strength.fair'), t('auth.strength.good'), t('auth.strength.strong')];
    final color = s < 2 ? k.down : (s < 4 ? k.warn : k.up);
    return Padding(
      padding: const EdgeInsets.only(top: 8),
      child: Column(
        children: [
          Row(
            children: [
              for (var i = 0; i < 4; i++) ...[
                if (i > 0) const SizedBox(width: 6),
                Expanded(
                  child: AnimatedContainer(
                    duration: const Duration(milliseconds: 200),
                    height: 4,
                    decoration: BoxDecoration(color: i < s ? color : k.surface3, borderRadius: BorderRadius.circular(2)),
                  ),
                ),
              ],
            ],
          ),
          const SizedBox(height: 6),
          Row(
            children: [
              Expanded(
                child: Text(
                  t('auth.strength.rule'),
                  style: context.text.caption.copyWith(color: k.fg3, fontWeight: FontWeight.w400),
                ),
              ),
              Text(value.isEmpty ? '' : labels[s], style: context.text.caption.copyWith(color: s >= 4 ? k.up : k.fg3)),
            ],
          ),
        ],
      ),
    );
  }
}

/// "Try the demo" (web TryDemo): Aetheris Markets' own sample-data demo, without an account. The web links to
/// demo.aetherismarkets.com; the app opens its own demo in place (AuthController.enterDemo), never the browser.
/// Hidden for white-label brokers.
class TryDemoCard extends ConsumerWidget {
  const TryDemoCard({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    if (!ref.watch(configProvider).tenantDefault) return const SizedBox.shrink();
    final t = context.t;
    final k = context.k;
    if (!t.has('auth.demo.tryTitle')) return const SizedBox.shrink();
    return Container(
      margin: const EdgeInsets.only(top: 22),
      padding: const EdgeInsets.fromLTRB(18, 16, 18, 16),
      decoration: BoxDecoration(
        color: k.emberSoft,
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: k.ember.withValues(alpha: 0.3)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(t('auth.demo.tryTitle'), style: context.text.headline.copyWith(fontSize: 14, fontWeight: FontWeight.w500)),
          const SizedBox(height: 4),
          Text(t('auth.demo.tryBody'), style: context.text.footnote.copyWith(color: k.fg2, fontSize: 13)),
          const SizedBox(height: 12),
          KButton(
            label: t('auth.demo.tryCta'),
            variant: KButtonVariant.outline,
            expand: true,
            trailingIcon: Directionality.of(context) == TextDirection.rtl ? LucideIcons.arrowLeft : LucideIcons.arrowRight,
            onPressed: () {
              KHaptics.success();
              ref.read(authProvider.notifier).enterDemo();
              // the router takes the demo client to the Dashboard
            },
          ),
        ],
      ),
    );
  }
}

/// Countries offered at sign-up (apps/crm/lib/countries.ts): ISO code, name, dial code.
const List<(String, String, String)> kCountries = [
  ('in', 'India', '+91'),
  ('ae', 'United Arab Emirates', '+971'),
  ('sa', 'Saudi Arabia', '+966'),
  ('qa', 'Qatar', '+974'),
  ('kw', 'Kuwait', '+965'),
  ('om', 'Oman', '+968'),
  ('bh', 'Bahrain', '+973'),
  ('eg', 'Egypt', '+20'),
  ('tr', 'Turkey', '+90'),
  ('vn', 'Vietnam', '+84'),
  ('my', 'Malaysia', '+60'),
  ('id', 'Indonesia', '+62'),
  ('th', 'Thailand', '+66'),
  ('ph', 'Philippines', '+63'),
  ('sg', 'Singapore', '+65'),
  ('bd', 'Bangladesh', '+880'),
  ('lk', 'Sri Lanka', '+94'),
  ('np', 'Nepal', '+977'),
  ('pk', 'Pakistan', '+92'),
  ('bt', 'Bhutan', '+975'),
  ('ng', 'Nigeria', '+234'),
  ('ke', 'Kenya', '+254'),
  ('ug', 'Uganda', '+256'),
  ('et', 'Ethiopia', '+251'),
  ('za', 'South Africa', '+27'),
  ('br', 'Brazil', '+55'),
  ('mx', 'Mexico', '+52'),
  ('gb', 'United Kingdom', '+44'),
  ('fr', 'France', '+33'),
];

/// Latest date of birth for someone who is 18 today.
DateTime maxDob([DateTime? now]) {
  final n = now ?? DateTime.now();
  return DateTime(n.year - 18, n.month, n.day);
}

/// The country list as an iOS sheet.
Future<String?> showCountrySheet(BuildContext context, String current) => showKSheet<String>(
  context,
  title: context.t('auth.field.country'),
  expand: true,
  builder: (ctx) => ListView(
    padding: const EdgeInsets.fromLTRB(16, 4, 16, 16),
    children: [
      KListSection(
        margin: EdgeInsets.zero,
        children: [
          for (final c in kCountries)
            KListRow(
              dense: true,
              leading: KFlag(c.$1, size: 24),
              title: c.$2,
              value: c.$3,
              selected: c.$1 == current,
              chevron: false,
              trailing: c.$1 == current ? Icon(LucideIcons.check, size: 18, color: ctx.k.ember) : null,
              onTap: () => Navigator.of(ctx).pop(c.$1),
            ),
        ],
      ),
    ],
  ),
);
