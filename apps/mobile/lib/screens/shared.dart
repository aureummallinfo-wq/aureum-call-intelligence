import 'dart:math' as math;
import 'dart:ui';

import 'package:material_ui/material_ui.dart';

import '../brand/brand_config.dart';
import '../models/call_record.dart';

// ── Aureum logo mark with animated glow ──

class AureumMark extends StatelessWidget {
  const AureumMark({super.key, this.size = 56});
  final double size;

  @override
  Widget build(BuildContext context) => Container(
    width: size,
    height: size,
    decoration: BoxDecoration(
      borderRadius: BorderRadius.circular(size * .26),
      gradient: const LinearGradient(
        colors: [Color(0xFF2F74FF), Color(0xFF155EEF), Color(0xFF0D47C9)],
        begin: Alignment.topLeft,
        end: Alignment.bottomRight,
      ),
      boxShadow: [
        BoxShadow(color: AureumBrand.primaryBright.withValues(alpha: .35), blurRadius: 32, spreadRadius: 1),
        BoxShadow(color: AureumBrand.gold.withValues(alpha: .12), blurRadius: 16, offset: const Offset(2, 2)),
      ],
    ),
    child: Stack(alignment: Alignment.center, children: [
      Icon(Icons.multiline_chart_rounded, color: Colors.white.withValues(alpha: .95), size: size * .52),
      Positioned(
        right: size * .15,
        top: size * .14,
        child: Container(
          width: size * .15,
          height: size * .15,
          decoration: BoxDecoration(
            shape: BoxShape.circle,
            gradient: AureumBrand.goldGradient,
            boxShadow: [BoxShadow(color: AureumBrand.gold.withValues(alpha: .5), blurRadius: 8)],
          ),
        ),
      ),
    ]),
  );
}

// ── Glass card — frosted-glass surface ──

class GlassCard extends StatelessWidget {
  const GlassCard({required this.child, this.padding, this.borderRadius = 18, this.borderColor, super.key});
  final Widget child;
  final EdgeInsets? padding;
  final double borderRadius;
  final Color? borderColor;

  @override
  Widget build(BuildContext context) => ClipRRect(
    borderRadius: BorderRadius.circular(borderRadius),
    child: BackdropFilter(
      filter: ImageFilter.blur(sigmaX: 12, sigmaY: 12),
      child: Container(
        padding: padding ?? const EdgeInsets.all(16),
        decoration: BoxDecoration(
          color: AureumBrand.surfaceGlass,
          borderRadius: BorderRadius.circular(borderRadius),
          border: Border.all(color: borderColor ?? AureumBrand.border.withValues(alpha: .5)),
          gradient: LinearGradient(
            colors: [
              AureumBrand.surface.withValues(alpha: .7),
              AureumBrand.surface.withValues(alpha: .4),
            ],
            begin: Alignment.topLeft,
            end: Alignment.bottomRight,
          ),
        ),
        child: child,
      ),
    ),
  );
}

// ── Health banner with glow ──

class HealthBanner extends StatelessWidget {
  const HealthBanner({
    required this.title,
    required this.message,
    required this.icon,
    required this.color,
    this.onTap,
    super.key,
  });
  final String title;
  final String message;
  final IconData icon;
  final Color color;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) => Material(
    color: Colors.transparent,
    child: InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(16),
      child: Container(
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(16),
          color: color.withValues(alpha: .08),
          border: Border.all(color: color.withValues(alpha: .25)),
          boxShadow: [BoxShadow(color: color.withValues(alpha: .06), blurRadius: 20)],
        ),
        child: Row(children: [
          Container(
            width: 40, height: 40,
            decoration: BoxDecoration(
              shape: BoxShape.circle,
              color: color.withValues(alpha: .15),
            ),
            child: Icon(icon, color: color, size: 20),
          ),
          const SizedBox(width: 14),
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(title, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 14)),
            const SizedBox(height: 2),
            Text(message, style: const TextStyle(color: AureumBrand.textSecondary, fontSize: 12, height: 1.3)),
          ])),
          if (onTap != null) const Icon(Icons.chevron_right_rounded, color: AureumBrand.textMuted, size: 20),
        ]),
      ),
    ),
  );
}

// ── Status pill ──

class StatusPill extends StatelessWidget {
  const StatusPill({required this.label, required this.color, this.icon, super.key});
  final String label;
  final Color color;
  final IconData? icon;

  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
    decoration: BoxDecoration(
      color: color.withValues(alpha: .1),
      borderRadius: BorderRadius.circular(99),
      border: Border.all(color: color.withValues(alpha: .3)),
    ),
    child: Row(mainAxisSize: MainAxisSize.min, children: [
      if (icon != null) ...[Icon(icon, size: 12, color: color), const SizedBox(width: 4)],
      Text(label, style: TextStyle(color: color, fontSize: 11, fontWeight: FontWeight.w700, letterSpacing: .2)),
    ]),
  );
}

// ── Animated counting number ──

class AnimatedCount extends StatelessWidget {
  const AnimatedCount({required this.value, this.style, this.suffix = '', super.key});
  final int value;
  final TextStyle? style;
  final String suffix;

  @override
  Widget build(BuildContext context) => TweenAnimationBuilder<int>(
    tween: IntTween(begin: 0, end: value),
    duration: const Duration(milliseconds: 900),
    curve: Curves.easeOutCubic,
    builder: (_, v, __) => Text('$v$suffix', style: style),
  );
}

// ── Shimmer placeholder ──

class ShimmerBlock extends StatefulWidget {
  const ShimmerBlock({this.width, this.height = 16, this.borderRadius = 8, super.key});
  final double? width;
  final double height;
  final double borderRadius;

  @override
  State<ShimmerBlock> createState() => _ShimmerBlockState();
}

class _ShimmerBlockState extends State<ShimmerBlock> with SingleTickerProviderStateMixin {
  late final AnimationController _ctrl;

  @override
  void initState() {
    super.initState();
    _ctrl = AnimationController(vsync: this, duration: const Duration(milliseconds: 1500))..repeat();
  }

  @override
  void dispose() {
    _ctrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AnimatedBuilder(
    animation: _ctrl,
    builder: (context, child) => Container(
      width: widget.width,
      height: widget.height,
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(widget.borderRadius),
        gradient: LinearGradient(
          colors: const [AureumBrand.shimmerBase, AureumBrand.shimmerHighlight, AureumBrand.shimmerBase],
          stops: [math.max(0, _ctrl.value - .3), _ctrl.value, math.min(1, _ctrl.value + .3)],
          begin: Alignment.centerLeft,
          end: Alignment.centerRight,
        ),
      ),
    ),
  );
}

// ── Gradient section header ──

class SectionHeader extends StatelessWidget {
  const SectionHeader({required this.title, this.action, this.onAction, super.key});
  final String title;
  final String? action;
  final VoidCallback? onAction;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(bottom: 10),
    child: Row(children: [
      Expanded(child: Text(title, style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800, letterSpacing: -.3))),
      if (action != null)
        GestureDetector(
          onTap: onAction,
          child: Text(action!, style: const TextStyle(color: AureumBrand.primaryBright, fontSize: 13, fontWeight: FontWeight.w600)),
        ),
    ]),
  );
}

// ── Empty state ──

class EmptyState extends StatelessWidget {
  const EmptyState({required this.icon, required this.title, required this.message, super.key});
  final IconData icon;
  final String title;
  final String message;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 56, horizontal: 28),
    child: Column(children: [
      Container(
        width: 72, height: 72,
        decoration: BoxDecoration(
          shape: BoxShape.circle,
          color: AureumBrand.surfaceRaised,
          border: Border.all(color: AureumBrand.border.withValues(alpha: .4)),
        ),
        child: Icon(icon, size: 32, color: AureumBrand.textMuted),
      ),
      const SizedBox(height: 18),
      Text(title, style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800)),
      const SizedBox(height: 6),
      Text(message, textAlign: TextAlign.center, style: const TextStyle(color: AureumBrand.textSecondary, fontSize: 13)),
    ]),
  );
}

// ── Call helpers ──

({String label, Color color, IconData icon}) recordingAppearance(RecordingState state) => switch (state) {
  RecordingState.available => (label: 'Available', color: AureumBrand.success, icon: Icons.graphic_eq_rounded),
  RecordingState.processing => (label: 'Processing', color: AureumBrand.info, icon: Icons.hourglass_top_rounded),
  RecordingState.pendingUpload => (label: 'Upload pending', color: AureumBrand.warning, icon: Icons.cloud_upload_outlined),
  RecordingState.reviewRequired => (label: 'Review required', color: AureumBrand.warning, icon: Icons.warning_amber_rounded),
  RecordingState.unsupported => (label: 'Unsupported', color: AureumBrand.textMuted, icon: Icons.block_rounded),
  RecordingState.failed => (label: 'Failed', color: AureumBrand.danger, icon: Icons.error_outline_rounded),
  RecordingState.none => (label: 'No recording', color: AureumBrand.textMuted, icon: Icons.mic_off_outlined),
};

IconData directionIcon(CallDirection direction) => switch (direction) {
  CallDirection.incoming => Icons.call_received_rounded,
  CallDirection.outgoing => Icons.call_made_rounded,
  CallDirection.missed => Icons.phone_missed_rounded,
  CallDirection.rejected => Icons.call_end_rounded,
};

Color directionColor(CallDirection direction) => switch (direction) {
  CallDirection.incoming => AureumBrand.info,
  CallDirection.outgoing => AureumBrand.success,
  CallDirection.missed => AureumBrand.danger,
  CallDirection.rejected => AureumBrand.warning,
};

String formatClock(DateTime value) {
  final hour = value.hour % 12 == 0 ? 12 : value.hour % 12;
  final minute = value.minute.toString().padLeft(2, '0');
  return '$hour:$minute ${value.hour >= 12 ? 'PM' : 'AM'}';
}

String formatRelativeTime(DateTime value) {
  final diff = DateTime.now().difference(value);
  if (diff.inMinutes < 1) return 'Just now';
  if (diff.inMinutes < 60) return '${diff.inMinutes}m ago';
  if (diff.inHours < 24) return '${diff.inHours}h ago';
  return '${diff.inDays}d ago';
}

class PagePadding extends StatelessWidget {
  const PagePadding({required this.child, super.key});
  final Widget child;

  @override
  Widget build(BuildContext context) => Padding(padding: const EdgeInsets.fromLTRB(16, 12, 16, 24), child: child);
}
