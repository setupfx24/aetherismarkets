// Report and block for what other clients write in copy trading: a master's profile and announcements.
// POST masters/{id}/report, POST masters/{id}/block, GET blocks (services/trading api/social_moderation.rs).
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../../core/api/api_providers.dart';
import '../../../i18n/i18n.dart';
import '../../../ui/ui.dart';
import '../social_api.dart';
import 'bits.dart';
import 'follow_sheet.dart';

const Map<String, String> _reasons = {
  'spam': 'app.moderation.rSpam',
  'misleading': 'app.moderation.rMisleading',
  'abusive': 'app.moderation.rAbusive',
  'other': 'app.moderation.rOther',
};

/// Everything a block changes: the lists, the open profile, the news of the copied masters.
void _refresh(WidgetRef ref) => ref
  ..invalidate(blockedMastersProvider)
  ..invalidate(leaderboardProvider)
  ..invalidate(fundsProvider)
  ..invalidate(masterProfileProvider)
  ..invalidate(subscriptionDetailProvider);

Future<void> showReportSheet(BuildContext context, {required int masterId, int? announcementId, String? invite}) => showKSheet<void>(
  context,
  builder: (_) => _ReportSheet(masterId: masterId, announcementId: announcementId, invite: invite),
);

Future<void> showBlockSheet(BuildContext context, {required int masterId, required String name, String? invite}) => showKSheet<void>(
  context,
  builder: (_) => _BlockSheet(masterId: masterId, name: name, invite: invite),
);

Future<void> showBlockedSheet(BuildContext context) => showKSheet<void>(context, title: context.t('app.moderation.blockedTitle'), builder: (_) => const _BlockedSheet());

/// Unblocks a master; the answer is a toast either way.
Future<void> unblockMaster(WidgetRef ref, BuildContext context, {required int masterId, required String name}) async {
  final t = context.t;
  try {
    await socialPost(ref, 'masters/$masterId/block', {'blocked': false});
    okToast(ref, t('app.moderation.unblockDone', {'name': name}));
    _refresh(ref);
  } on ApiException catch (e) {
    if (context.mounted) errToast(ref, context, t('app.moderation.failed'), e);
  }
}

class _ReportSheet extends ConsumerStatefulWidget {
  const _ReportSheet({required this.masterId, this.announcementId, this.invite});
  final int masterId;
  final int? announcementId;
  final String? invite;

  @override
  ConsumerState<_ReportSheet> createState() => _ReportSheetState();
}

class _ReportSheetState extends ConsumerState<_ReportSheet> {
  final _details = TextEditingController();
  String? _reason;
  bool _busy = false;

  @override
  void dispose() {
    _details.dispose();
    super.dispose();
  }

  Future<void> _send() async {
    final t = context.t;
    setState(() => _busy = true);
    try {
      await socialPost(ref, 'masters/${widget.masterId}/report', {
        'reason': _reason,
        if (_details.text.trim().isNotEmpty) 'details': _details.text.trim(),
        'announcementId': ?widget.announcementId,
        'invite': ?widget.invite,
      });
      okToast(ref, t('app.moderation.sent'), t('app.moderation.sentText'));
      if (mounted) Navigator.of(context).pop();
    } on ApiException catch (e) {
      if (mounted) errToast(ref, context, t('app.moderation.failed'), e);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = context.t;
    return KSheetContent(
      footer: KButton(label: t('app.moderation.send'), size: KButtonSize.lg, expand: true, loading: _busy, onPressed: _reason == null || _busy ? null : _send),
      children: [
        SheetTitle(title: t('app.moderation.reportTitle'), description: t('app.moderation.reportText')),
        for (final e in _reasons.entries) ...[
          RadioCard(selected: _reason == e.key, title: t(e.value), onSelect: () => setState(() => _reason = e.key)),
          const SizedBox(height: 8),
        ],
        const SizedBox(height: 4),
        TextArea(controller: _details, label: t('app.moderation.details'), maxLength: 1000, lines: 3),
      ],
    );
  }
}

class _BlockSheet extends ConsumerStatefulWidget {
  const _BlockSheet({required this.masterId, required this.name, this.invite});
  final int masterId;
  final String name;
  final String? invite;

  @override
  ConsumerState<_BlockSheet> createState() => _BlockSheetState();
}

class _BlockSheetState extends ConsumerState<_BlockSheet> {
  bool _busy = false;

  Future<void> _block() async {
    final t = context.t;
    setState(() => _busy = true);
    try {
      await socialPost(ref, 'masters/${widget.masterId}/block', {'blocked': true, 'invite': ?widget.invite});
      okToast(ref, t('app.moderation.blockDone', {'name': widget.name}));
      _refresh(ref);
      if (mounted) Navigator.of(context).pop();
    } on ApiException catch (e) {
      if (mounted) errToast(ref, context, t('app.moderation.failed'), e);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = context.t;
    return KSheetContent(
      footer: KButton(label: t('app.moderation.block'), icon: LucideIcons.ban, size: KButtonSize.lg, expand: true, loading: _busy, onPressed: _busy ? null : _block),
      children: [
        SheetTitle(title: t('app.moderation.blockTitle', {'name': widget.name}), description: t('app.moderation.blockText')),
      ],
    );
  }
}

class _BlockedSheet extends ConsumerWidget {
  const _BlockedSheet();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = context.t;
    final items = ref.watch(blockedMastersProvider).value ?? const [];
    return KSheetContent(
      children: [
        if (items.isEmpty) const EmptyRow('—'),
        for (final m in items)
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 6),
            child: Row(
              children: [
                KAvatar(name: m.name),
                const SizedBox(width: 12),
                Expanded(child: Text(m.name, maxLines: 1, overflow: TextOverflow.ellipsis, style: context.text.label)),
                KTextButton(label: t('app.moderation.unblock'), onPressed: () => unblockMaster(ref, context, masterId: m.id, name: m.name)),
              ],
            ),
          ),
      ],
    );
  }
}
