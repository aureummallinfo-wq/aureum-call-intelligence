import 'package:material_ui/material_ui.dart';

import '../app.dart';
import '../brand/brand_config.dart';

class SyncStatusCard extends StatefulWidget {
  const SyncStatusCard({required this.controller, super.key});
  final AppController controller;

  @override
  State<SyncStatusCard> createState() => _SyncStatusCardState();
}

class _SyncStatusCardState extends State<SyncStatusCard> {
  bool _syncing = false;
  DateTime? _lastSyncAt;

  Future<void> _triggerSync() async {
    setState(() => _syncing = true);
    final ok = await widget.controller.bridge.triggerSync();
    if (ok) {
      _lastSyncAt = DateTime.now();
      await widget.controller.initialize();
    }
    if (mounted) setState(() => _syncing = false);
  }

  String _formatLastSync() {
    if (_lastSyncAt == null) return 'Not synced yet';
    final diff = DateTime.now().difference(_lastSyncAt!);
    if (diff.inSeconds < 60) return 'Synced just now';
    if (diff.inMinutes < 60) return 'Synced ${diff.inMinutes}m ago';
    if (diff.inHours < 24) return 'Synced ${diff.inHours}h ago';
    return 'Synced ${diff.inDays}d ago';
  }

  @override
  Widget build(BuildContext context) {
    final pending = widget.controller.device.pendingEvents;
    final hasPending = pending > 0;

    final accent = hasPending ? const Color(0xFFF59E0B) : AureumBrand.primaryBright;
    final bgColor = hasPending
        ? const Color(0xFFF59E0B).withValues(alpha: 0.08)
        : AureumBrand.primaryBright.withValues(alpha: 0.05);

    return Container(
      margin: const EdgeInsets.fromLTRB(16, 8, 16, 8),
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: bgColor,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: accent.withValues(alpha: 0.3)),
      ),
      child: Row(
        children: [
          Container(
            width: 44,
            height: 44,
            decoration: BoxDecoration(
              color: accent.withValues(alpha: 0.15),
              borderRadius: BorderRadius.circular(12),
            ),
            child: Icon(
              hasPending ? Icons.cloud_upload_outlined : Icons.cloud_done_outlined,
              color: accent,
              size: 22,
            ),
          ),
          const SizedBox(width: 14),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(
                  hasPending ? '$pending call${pending == 1 ? '' : 's'} pending sync' : 'All calls synced',
                  style: const TextStyle(
                    fontSize: 15,
                    fontWeight: FontWeight.w600,
                    color: Colors.white,
                  ),
                ),
                const SizedBox(height: 2),
                Text(
                  _formatLastSync(),
                  style: TextStyle(
                    fontSize: 12,
                    color: Colors.white.withValues(alpha: 0.6),
                  ),
                ),
              ],
            ),
          ),
          if (hasPending || true)
            TextButton.icon(
              onPressed: _syncing ? null : _triggerSync,
              style: TextButton.styleFrom(
                foregroundColor: accent,
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
                backgroundColor: accent.withValues(alpha: 0.1),
              ),
              icon: _syncing
                  ? SizedBox(
                      width: 14,
                      height: 14,
                      child: CircularProgressIndicator(strokeWidth: 2, color: accent),
                    )
                  : Icon(Icons.refresh_rounded, size: 18, color: accent),
              label: Text(
                _syncing ? 'Syncing...' : 'Sync now',
                style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600),
              ),
            ),
        ],
      ),
    );
  }
}
