import 'dart:ui';

import 'package:material_ui/material_ui.dart';

import '../data/api_client.dart';

class AnalyticsScreen extends StatefulWidget {
  const AnalyticsScreen({super.key, required this.api});

  final ApiClient api;

  @override
  State<AnalyticsScreen> createState() => _AnalyticsScreenState();
}

class _AnalyticsScreenState extends State<AnalyticsScreen> {
  String _range = '7d';
  Map<String, dynamic>? _data;
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    try {
      final data = await widget.api.getAnalyticsSummary(range: _range);
      if (mounted) setState(() { _data = data; _loading = false; });
    } catch (_) {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: const Color(0xFF0A0A0F),
      appBar: AppBar(
        backgroundColor: Colors.transparent,
        elevation: 0,
        title: const Text('Analytics', style: TextStyle(color: Colors.white)),
        iconTheme: const IconThemeData(color: Colors.white),
      ),
      body: Column(
        children: [
          // Range selector
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
            child: Row(
              children: ['1d', '7d', '30d', '90d'].map((r) {
                final selected = _range == r;
                return Padding(
                  padding: const EdgeInsets.only(right: 8),
                  child: ChoiceChip(
                    label: Text(r, style: TextStyle(color: selected ? Colors.black : Colors.white, fontSize: 13)),
                    selected: selected,
                    selectedColor: const Color(0xFFD4AF37),
                    backgroundColor: Colors.white.withAlpha(13),
                    side: BorderSide.none,
                    onSelected: (_) {
                      setState(() => _range = r);
                      _load();
                    },
                  ),
                );
              }).toList(),
            ),
          ),

          // Content
          Expanded(
            child: _loading
                ? const Center(child: CircularProgressIndicator(color: Color(0xFFD4AF37)))
                : _data == null
                    ? const Center(child: Text('No data', style: TextStyle(color: Colors.white54)))
                    : _buildContent(),
          ),
        ],
      ),
    );
  }

  Widget _buildContent() {
    final d = _data!;
    return SingleChildScrollView(
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          // Top stats
          Row(
            children: [
              Expanded(child: _statCard('Total calls', '${d['totalCalls'] ?? 0}', Icons.phone, Colors.blue)),
              const SizedBox(width: 12),
              Expanded(child: _statCard('Answered', '${d['answered'] ?? 0}', Icons.call_received, Colors.green)),
            ],
          ),
          const SizedBox(height: 12),
          Row(
            children: [
              Expanded(child: _statCard('Missed', '${d['missed'] ?? 0}', Icons.call_missed, Colors.red)),
              const SizedBox(width: 12),
              Expanded(child: _statCard('Recordings', '${d['recordings'] ?? 0}', Icons.mic, const Color(0xFFD4AF37))),
            ],
          ),
          const SizedBox(height: 12),
          Row(
            children: [
              Expanded(child: _statCard('Avg duration', _formatDuration(d['avgDuration'] as int? ?? 0), Icons.timer, Colors.purple)),
              const SizedBox(width: 12),
              Expanded(child: _statCard('Employees', '${d['activeEmployees'] ?? 0}', Icons.people, Colors.teal)),
            ],
          ),
          const SizedBox(height: 12),
          Row(
            children: [
              Expanded(child: _statCard('Devices', '${d['devicesOnline'] ?? 0}', Icons.phone_android, Colors.orange)),
              const SizedBox(width: 12),
              Expanded(child: _statCard('Webhooks', '${d['webhooksSent'] ?? 0}', Icons.webhook, Colors.indigo)),
            ],
          ),

          // Top employees
          if (d['topEmployees'] != null && (d['topEmployees'] as List).isNotEmpty) ...[
            const SizedBox(height: 24),
            const Text('Top employees', style: TextStyle(color: Colors.white, fontSize: 18, fontWeight: FontWeight.w600)),
            const SizedBox(height: 12),
            ...((d['topEmployees'] as List).map((emp) {
              return Container(
                margin: const EdgeInsets.only(bottom: 8),
                padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
                decoration: BoxDecoration(
                  color: Colors.white.withAlpha(13),
                  borderRadius: BorderRadius.circular(12),
                  border: Border.all(color: Colors.white.withAlpha(13)),
                ),
                child: Row(
                  children: [
                    CircleAvatar(
                      radius: 18,
                      backgroundColor: const Color(0xFFD4AF37).withAlpha(38),
                      child: Text(
                        ((emp['displayName'] as String?) ?? '?')[0].toUpperCase(),
                        style: const TextStyle(color: Color(0xFFD4AF37), fontWeight: FontWeight.bold),
                      ),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Text(
                        emp['displayName'] as String? ?? 'Unknown',
                        style: const TextStyle(color: Colors.white, fontSize: 14),
                      ),
                    ),
                    Text(
                      '${emp['callCount'] ?? 0} calls',
                      style: const TextStyle(color: Color(0xFFD4AF37), fontSize: 14, fontWeight: FontWeight.w600),
                    ),
                  ],
                ),
              );
            })),
          ],
        ],
      ),
    );
  }

  Widget _statCard(String label, String value, IconData icon, Color color) {
    return ClipRRect(
      borderRadius: BorderRadius.circular(16),
      child: BackdropFilter(
        filter: ImageFilter.blur(sigmaX: 20, sigmaY: 20),
        child: Container(
          padding: const EdgeInsets.all(16),
          decoration: BoxDecoration(
            color: Colors.white.withAlpha(13),
            borderRadius: BorderRadius.circular(16),
            border: Border.all(color: Colors.white.withAlpha(13)),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Icon(icon, color: color, size: 24),
              const SizedBox(height: 8),
              Text(value, style: const TextStyle(color: Colors.white, fontSize: 22, fontWeight: FontWeight.bold)),
              const SizedBox(height: 2),
              Text(label, style: TextStyle(color: Colors.white.withAlpha(128), fontSize: 12)),
            ],
          ),
        ),
      ),
    );
  }

  String _formatDuration(int seconds) {
    if (seconds < 60) return '${seconds}s';
    final m = seconds ~/ 60;
    final s = seconds % 60;
    return '${m}m ${s}s';
  }
}
