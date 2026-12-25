import 'package:material_ui/material_ui.dart';

import '../app.dart';
import '../brand/brand_config.dart';
import '../data/api_client.dart';
import '../models/call_record.dart';
import 'call_detail.dart';
import 'device_health.dart';
import 'settings_screen.dart';
import 'shared.dart';
import 'sync_status_card.dart';

// ── Main shell with animated navigation ──

class MainShell extends StatefulWidget {
  const MainShell({required this.controller, super.key});
  final AppController controller;

  @override
  State<MainShell> createState() => _MainShellState();
}

class _MainShellState extends State<MainShell> {
  int _index = 0;

  @override
  Widget build(BuildContext context) {
    final c = widget.controller;
    return Scaffold(
      body: AnimatedSwitcher(
        duration: const Duration(milliseconds: 300),
        switchInCurve: Curves.easeOutCubic,
        child: [
          DashboardScreen(controller: c, onViewCalls: () => setState(() => _index = 1), key: const ValueKey('dash')),
          CallsScreen(controller: c, key: const ValueKey('calls')),
          FollowUpsScreen(controller: c, key: const ValueKey('follow')),
          MoreScreen(controller: c, key: const ValueKey('more')),
        ][_index],
      ),
      bottomNavigationBar: Container(
        decoration: BoxDecoration(
          border: Border(top: BorderSide(color: AureumBrand.border.withValues(alpha: .4))),
        ),
        child: NavigationBar(
          selectedIndex: _index,
          onDestinationSelected: (i) => setState(() => _index = i),
          destinations: const [
            NavigationDestination(icon: Icon(Icons.home_outlined), selectedIcon: Icon(Icons.home_rounded), label: 'Home'),
            NavigationDestination(icon: Icon(Icons.call_outlined), selectedIcon: Icon(Icons.call_rounded), label: 'Calls'),
            NavigationDestination(icon: Icon(Icons.event_outlined), selectedIcon: Icon(Icons.event_rounded), label: 'Follow-ups'),
            NavigationDestination(icon: Icon(Icons.more_horiz_rounded), selectedIcon: Icon(Icons.grid_view_rounded), label: 'More'),
          ],
        ),
      ),
    );
  }
}

// ── Premium dashboard ──

class DashboardScreen extends StatelessWidget {
  const DashboardScreen({required this.controller, required this.onViewCalls, super.key});
  final AppController controller;
  final VoidCallback onViewCalls;

  static int _count(dynamic value, int fallback) =>
      value is num ? value.toInt() : int.tryParse(value?.toString() ?? '') ?? fallback;

  @override
  Widget build(BuildContext context) {
    final calls = controller.calls;
    final dashboard = controller.dashboardData;
    final summary = dashboard?['summary'] as Map<String, dynamic>?;

    final totalCalls = summary?['total_calls'] as int? ?? calls.length;
    final connected = summary?['connected_calls'] as int? ?? calls.where((c) => c.durationSeconds > 0).length;
    final missed = summary?['missed_calls'] as int? ?? calls.where((c) => c.direction == CallDirection.missed).length;
    final talkSecs = _count(summary?['total_duration_seconds'], calls.fold<int>(0, (s, c) => s + c.durationSeconds));
    final connectRate = totalCalls > 0 ? (connected / totalCalls * 100).round() : 0;

    return Scaffold(
      body: RefreshIndicator(
        color: AureumBrand.primaryBright,
        onRefresh: controller.refresh,
        child: CustomScrollView(slivers: [
          SliverAppBar(
            expandedHeight: 120,
            floating: true,
            pinned: true,
            backgroundColor: AureumBrand.background,
            flexibleSpace: FlexibleSpaceBar(
              background: Container(
                decoration: const BoxDecoration(gradient: AureumBrand.heroGradient),
                child: SafeArea(
                  child: Padding(
                    padding: const EdgeInsets.fromLTRB(20, 8, 20, 0),
                    child: Row(children: [
                      const AureumMark(size: 44),
                      const SizedBox(width: 14),
                      Expanded(child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Text(_greeting(), style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w800, letterSpacing: -.4)),
                          const SizedBox(height: 2),
                          Text(controller.employeeName, style: const TextStyle(color: AureumBrand.textSecondary, fontSize: 13)),
                        ],
                      )),
                      const _NotificationBell(),
                    ]),
                  ),
                ),
              ),
            ),
          ),
          SliverPadding(
            padding: const EdgeInsets.fromLTRB(16, 8, 16, 100),
            sliver: SliverList.list(children: [
              if (controller.errorMessage != null) ...[
                const HealthBanner(title: 'Could not load data', message: 'Pull down to retry.', icon: Icons.cloud_off_rounded, color: AureumBrand.warning),
                const SizedBox(height: 14),
              ],
              HealthBanner(
                title: (controller.device.enrolled && controller.device.callLogPermission) ? 'Call tracking active' : 'Device needs setup',
                message: controller.device.enrolled && controller.device.callLogPermission
                    ? controller.device.recordingEnabled ? 'Metadata and consented audio where supported' : 'New business call metadata only'
                    : 'Pairing and call-log permission required',
                icon: (controller.device.enrolled && controller.device.callLogPermission) ? Icons.verified_user_rounded : Icons.warning_amber_rounded,
                color: (controller.device.enrolled && controller.device.callLogPermission) ? AureumBrand.success : AureumBrand.warning,
                onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => DeviceHealthScreen(device: controller.device))),
              ),
              const SizedBox(height: 12),
              SyncStatusCard(controller: controller),
              const SizedBox(height: 8),
              Row(children: [
                Expanded(child: _PremiumMetricCard(label: 'Total calls', value: totalCalls, icon: Icons.call_rounded, color: AureumBrand.primaryBright, gradient: AureumBrand.primaryGradient)),
                const SizedBox(width: 10),
                Expanded(child: _PremiumMetricCard(label: 'Connected', value: connected, icon: Icons.phone_in_talk_rounded, color: AureumBrand.success)),
              ]),
              const SizedBox(height: 10),
              Row(children: [
                Expanded(child: _PremiumMetricCard(label: 'Missed', value: missed, icon: Icons.phone_missed_rounded, color: AureumBrand.danger)),
                const SizedBox(width: 10),
                Expanded(child: _PremiumMetricCard(label: 'Connect rate', value: connectRate, suffix: '%', icon: Icons.trending_up_rounded, color: AureumBrand.gold, gradient: AureumBrand.goldGradient)),
              ]),
              const SizedBox(height: 10),
              GlassCard(
                padding: const EdgeInsets.all(18),
                child: Row(children: [
                  Container(
                    width: 48, height: 48,
                    decoration: BoxDecoration(borderRadius: BorderRadius.circular(14), gradient: AureumBrand.goldGradient),
                    child: const Icon(Icons.timer_rounded, color: AureumBrand.background, size: 24),
                  ),
                  const SizedBox(width: 16),
                  Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    const Text('Total talk time', style: TextStyle(color: AureumBrand.textSecondary, fontSize: 12)),
                    AnimatedCount(value: talkSecs ~/ 60, suffix: 'm ${talkSecs % 60}s', style: const TextStyle(fontSize: 28, fontWeight: FontWeight.w900, letterSpacing: -.5)),
                  ])),
                  Column(children: [
                    Text('${(talkSecs / (totalCalls > 0 ? totalCalls : 1)).round()}s', style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w800, color: AureumBrand.gold)),
                    const Text('avg/call', style: TextStyle(color: AureumBrand.textMuted, fontSize: 11)),
                  ]),
                ]),
              ),
              if (dashboard?['agentPerformance'] case final List agents when agents.isNotEmpty) ...[
                const SizedBox(height: 24),
                const SectionHeader(title: 'Team leaderboard'),
                ...agents.take(5).indexed.map((e) {
                  final (i, agent) = e;
                  final a = agent as Map<String, dynamic>;
                  return Padding(
                    padding: const EdgeInsets.only(bottom: 8),
                    child: GlassCard(
                      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
                      borderColor: i == 0 ? AureumBrand.gold.withValues(alpha: .4) : null,
                      child: Row(children: [
                        Container(
                          width: 28, height: 28,
                          decoration: BoxDecoration(shape: BoxShape.circle, color: i == 0 ? AureumBrand.gold.withValues(alpha: .2) : AureumBrand.surfaceRaised),
                          child: Center(child: Text('${i + 1}', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 12, color: i == 0 ? AureumBrand.gold : AureumBrand.textSecondary))),
                        ),
                        const SizedBox(width: 12),
                        CircleAvatar(radius: 18, backgroundColor: AureumBrand.primarySoft, child: Text((a['display_name'] as String? ?? 'A')[0].toUpperCase(), style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 14))),
                        const SizedBox(width: 10),
                        Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                          Text(a['display_name'] as String? ?? 'Agent', style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13)),
                          Text('${a['total_calls'] ?? 0} calls • ${a['connected_calls'] ?? 0} connected', style: const TextStyle(color: AureumBrand.textSecondary, fontSize: 11)),
                        ])),
                        Text('${_count(a['total_duration_seconds'], 0) ~/ 60}m', style: const TextStyle(color: AureumBrand.gold, fontWeight: FontWeight.w800, fontSize: 14)),
                      ]),
                    ),
                  );
                }),
              ],
              const SizedBox(height: 24),
              SectionHeader(title: 'Recent calls', action: 'View all', onAction: onViewCalls),
              if (calls.isEmpty)
                const EmptyState(icon: Icons.call_outlined, title: 'No calls yet', message: 'Business calls will appear here once tracking starts.')
              else
                ...calls.take(4).map((call) => Padding(padding: const EdgeInsets.only(bottom: 8), child: _PremiumCallCard(call: call, api: controller.api))),
            ]),
          ),
        ]),
      ),
    );
  }

  String _greeting() {
    final hour = DateTime.now().hour;
    if (hour < 12) return 'Good morning';
    if (hour < 17) return 'Good afternoon';
    return 'Good evening';
  }
}

class _PremiumMetricCard extends StatelessWidget {
  const _PremiumMetricCard({required this.label, required this.value, required this.icon, required this.color, this.gradient, this.suffix = ''});
  final String label;
  final int value;
  final IconData icon;
  final Color color;
  final Gradient? gradient;
  final String suffix;

  @override
  Widget build(BuildContext context) => GlassCard(
    padding: const EdgeInsets.all(16),
    child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
      Container(
        width: 36, height: 36,
        decoration: BoxDecoration(borderRadius: BorderRadius.circular(10), gradient: gradient, color: gradient == null ? color.withValues(alpha: .15) : null),
        child: Icon(icon, color: gradient != null ? AureumBrand.background : color, size: 18),
      ),
      const SizedBox(height: 12),
      AnimatedCount(value: value, suffix: suffix, style: const TextStyle(fontSize: 28, fontWeight: FontWeight.w900, letterSpacing: -.5)),
      Text(label, style: const TextStyle(color: AureumBrand.textSecondary, fontSize: 12)),
    ]),
  );
}

class _NotificationBell extends StatelessWidget {
  const _NotificationBell();

  @override
  Widget build(BuildContext context) => IconButton(
    onPressed: () => ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('No new alerts.'))),
    icon: const Icon(Icons.notifications_none_rounded, size: 24),
  );
}

class _PremiumCallCard extends StatelessWidget {
  const _PremiumCallCard({required this.call, required this.api});
  final CallRecord call;
  final ApiClient api;

  @override
  Widget build(BuildContext context) {
    final rec = recordingAppearance(call.recordingState);
    return GlassCard(
      padding: EdgeInsets.zero,
      child: InkWell(
        borderRadius: BorderRadius.circular(18),
        onTap: () => Navigator.of(context).push(
          PageRouteBuilder(
              pageBuilder: (_, __, ___) => CallDetailScreen(call: call, apiClient: api),
            transitionsBuilder: (_, a, __, child) => SlideTransition(
              position: Tween(begin: const Offset(1, 0), end: Offset.zero).animate(CurvedAnimation(parent: a, curve: Curves.easeOutCubic)),
              child: child,
            ),
          ),
        ),
        child: Padding(
          padding: const EdgeInsets.all(14),
          child: Row(children: [
            Container(
              width: 46, height: 46,
              decoration: BoxDecoration(borderRadius: BorderRadius.circular(14), color: directionColor(call.direction).withValues(alpha: .12), border: Border.all(color: directionColor(call.direction).withValues(alpha: .2))),
              child: Icon(directionIcon(call.direction), color: directionColor(call.direction), size: 20),
            ),
            const SizedBox(width: 12),
            Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [
                Expanded(child: Text(call.customerName, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 14))),
                Text(formatRelativeTime(call.startedAt), style: const TextStyle(color: AureumBrand.textMuted, fontSize: 11)),
              ]),
              const SizedBox(height: 4),
              Text('${call.phoneNumber} • ${call.durationLabel}', style: const TextStyle(color: AureumBrand.textSecondary, fontSize: 12)),
              const SizedBox(height: 8),
              Wrap(spacing: 6, runSpacing: 4, children: [
                StatusPill(label: rec.label, color: rec.color, icon: rec.icon),
                StatusPill(
                  label: call.syncState == SyncState.synced ? 'Synced' : 'On device',
                  color: call.syncState == SyncState.synced ? AureumBrand.success : AureumBrand.info,
                  icon: call.syncState == SyncState.synced ? Icons.cloud_done_outlined : Icons.sync_rounded,
                ),
                if (call.disposition != null) StatusPill(label: call.disposition!, color: AureumBrand.gold, icon: Icons.label_outline_rounded),
              ]),
            ])),
            const SizedBox(width: 4),
            const Icon(Icons.chevron_right_rounded, color: AureumBrand.textMuted, size: 18),
          ]),
        ),
      ),
    );
  }
}

// ── Calls screen ──

class CallsScreen extends StatefulWidget {
  const CallsScreen({required this.controller, super.key});
  final AppController controller;

  @override
  State<CallsScreen> createState() => _CallsScreenState();
}

class _CallsScreenState extends State<CallsScreen> {
  String query = '';
  CallDirection? filter;

  @override
  Widget build(BuildContext context) {
    final filtered = widget.controller.calls.where((call) {
      final matchQ = query.isEmpty || call.customerName.toLowerCase().contains(query.toLowerCase()) || call.phoneNumber.contains(query);
      return matchQ && (filter == null || call.direction == filter);
    }).toList();
    return Scaffold(
      appBar: AppBar(title: const Text('Calls')),
      body: Column(children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 4, 16, 8),
          child: TextField(
            onChanged: (v) => setState(() => query = v),
            decoration: InputDecoration(
              hintText: 'Search customer or number...',
              prefixIcon: const Icon(Icons.search_rounded, size: 20),
              suffixIcon: query.isNotEmpty ? IconButton(icon: const Icon(Icons.clear_rounded, size: 18), onPressed: () => setState(() => query = '')) : null,
            ),
          ),
        ),
        SizedBox(
          height: 42,
          child: ListView(scrollDirection: Axis.horizontal, padding: const EdgeInsets.symmetric(horizontal: 16), children: [
            _FilterChip(label: 'All', selected: filter == null, onTap: () => setState(() => filter = null)),
            _FilterChip(label: 'Outgoing', selected: filter == CallDirection.outgoing, onTap: () => setState(() => filter = CallDirection.outgoing)),
            _FilterChip(label: 'Incoming', selected: filter == CallDirection.incoming, onTap: () => setState(() => filter = CallDirection.incoming)),
            _FilterChip(label: 'Missed', selected: filter == CallDirection.missed, onTap: () => setState(() => filter = CallDirection.missed)),
          ]),
        ),
        const SizedBox(height: 8),
        Expanded(
          child: filtered.isEmpty
              ? const EmptyState(icon: Icons.search_off_rounded, title: 'No matching calls', message: 'Try another search or filter.')
              : ListView.builder(
                  padding: const EdgeInsets.fromLTRB(16, 0, 16, 28),
                  itemCount: filtered.length,
                  itemBuilder: (_, i) => Padding(padding: const EdgeInsets.only(bottom: 8), child: _PremiumCallCard(call: filtered[i], api: widget.controller.api)),
                ),
        ),
      ]),
    );
  }
}

class _FilterChip extends StatelessWidget {
  const _FilterChip({required this.label, required this.selected, required this.onTap});
  final String label;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(right: 8),
    child: ChoiceChip(label: Text(label), selected: selected, onSelected: (_) => onTap(), selectedColor: AureumBrand.primarySoft, checkmarkColor: AureumBrand.primaryBright),
  );
}

// ── Follow-ups screen ──

class FollowUpsScreen extends StatefulWidget {
  const FollowUpsScreen({required this.controller, super.key});
  final AppController controller;

  @override
  State<FollowUpsScreen> createState() => _FollowUpsScreenState();
}

class _FollowUpsScreenState extends State<FollowUpsScreen> {
  List<dynamic>? followUps;
  bool loading = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => loading = true);
    try { followUps = await widget.controller.api.getFollowUps(); } catch (_) { followUps = null; }
    if (mounted) setState(() => loading = false);
  }

  @override
  Widget build(BuildContext context) {
    final localItems = widget.controller.calls.where((c) => c.disposition?.contains('Follow-up') == true).toList();
    final hasApi = followUps != null && followUps!.isNotEmpty;
    return Scaffold(
      appBar: AppBar(title: const Text('Follow-ups')),
      body: RefreshIndicator(
        color: AureumBrand.primaryBright,
        onRefresh: _load,
        child: ListView(padding: const EdgeInsets.fromLTRB(16, 8, 16, 28), children: [
          HealthBanner(title: hasApi ? '${followUps!.length} follow-ups pending' : '${localItems.length} follow-ups due', message: 'Complete outcomes to keep the pipeline accurate.', icon: Icons.event_available_outlined, color: AureumBrand.warning),
          const SizedBox(height: 16),
          if (loading)
            const Center(child: Padding(padding: EdgeInsets.all(40), child: CircularProgressIndicator()))
          else if (followUps == null)
            Center(child: OutlinedButton.icon(onPressed: _load, icon: const Icon(Icons.refresh), label: const Text('Could not load follow-ups. Retry')))
          else if (hasApi)
            ...followUps!.map((fu) => Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: GlassCard(padding: const EdgeInsets.all(14), child: Row(children: [
                Container(width: 40, height: 40, decoration: BoxDecoration(borderRadius: BorderRadius.circular(12), color: AureumBrand.warningSoft), child: const Icon(Icons.schedule_rounded, color: AureumBrand.warning, size: 20)),
                const SizedBox(width: 12),
                Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text('${fu['disposition'] ?? 'Follow-up'} • ...${fu['remote_number_last4'] ?? ''}', style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13)),
                  Text('Due ${fu['follow_up_at']?.toString().substring(0, 10) ?? 'today'}', style: const TextStyle(color: AureumBrand.textSecondary, fontSize: 12)),
                ])),
                const Icon(Icons.chevron_right_rounded, color: AureumBrand.textMuted, size: 18),
              ])),
            ))
          else if (localItems.isEmpty)
            const EmptyState(icon: Icons.task_alt_rounded, title: 'All caught up', message: 'Follow-ups will appear here after calls.')
          else
            ...localItems.map((call) => Padding(padding: const EdgeInsets.only(bottom: 8), child: _PremiumCallCard(call: call, api: widget.controller.api))),
        ]),
      ),
    );
  }
}

// ── More / Settings screen ──

class MoreScreen extends StatelessWidget {
  const MoreScreen({required this.controller, super.key});
  final AppController controller;

  @override
  Widget build(BuildContext context) {
    final role = controller.authStore.role ?? 'agent';
    final isManager = role == 'owner' || role == 'admin' || role == 'manager';
    return Scaffold(
      appBar: AppBar(title: const Text('More')),
      body: ListView(padding: const EdgeInsets.fromLTRB(16, 8, 16, 28), children: [
        GlassCard(padding: const EdgeInsets.all(18), child: Row(children: [
          Container(
            width: 52, height: 52,
            decoration: BoxDecoration(borderRadius: BorderRadius.circular(16), gradient: AureumBrand.primaryGradient),
            child: Center(child: Text(controller.employeeName.isEmpty ? 'A' : controller.employeeName[0].toUpperCase(), style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w800, color: Colors.white))),
          ),
          const SizedBox(width: 14),
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(controller.employeeName, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
            const SizedBox(height: 2),
            Text('${controller.workspace} • ${role[0].toUpperCase()}${role.substring(1)}', style: const TextStyle(color: AureumBrand.textSecondary, fontSize: 12)),
          ])),
          const StatusPill(label: 'Active', color: AureumBrand.success, icon: Icons.circle),
        ])),
        const SizedBox(height: 16),
        GlassCard(padding: EdgeInsets.zero, child: Column(children: [
          _MenuTile(icon: Icons.health_and_safety_outlined, title: 'Device health', subtitle: 'Permissions, sync and system status', onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => DeviceHealthScreen(device: controller.device)))),
          if (isManager) ...[
            Divider(height: 1, color: AureumBrand.border.withValues(alpha: .3)),
            _MenuTile(icon: Icons.people_outline_rounded, title: 'Team management', subtitle: 'Teams, agents and device fleet', onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => TeamManagementScreen(controller: controller)))),
          ],
          Divider(height: 1, color: AureumBrand.border.withValues(alpha: .3)),
          _MenuTile(icon: Icons.settings_outlined, title: 'Settings', subtitle: 'Sync, recording, webhooks and retention', onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => SettingsScreen(controller: controller)))),
          Divider(height: 1, color: AureumBrand.border.withValues(alpha: .3)),
          const _MenuTile(icon: Icons.policy_outlined, title: 'Privacy & retention', subtitle: 'Company policy and disclosures'),
          Divider(height: 1, color: AureumBrand.border.withValues(alpha: .3)),
          const _MenuTile(icon: Icons.description_outlined, title: 'Open-source licences', subtitle: 'Licences and legal notices'),
        ])),
        const SizedBox(height: 20),
        if (controller.errorMessage != null)
          Padding(
            padding: const EdgeInsets.only(bottom: 12),
            child: Text(controller.errorMessage!, style: const TextStyle(color: AureumBrand.warning)),
          ),
        OutlinedButton.icon(
          onPressed: controller.loading ? null : controller.signOut,
          icon: const Icon(Icons.logout_rounded),
          label: const Text('Sign out'),
          style: OutlinedButton.styleFrom(foregroundColor: AureumBrand.danger, side: BorderSide(color: AureumBrand.danger.withValues(alpha: .3))),
        ),
        const SizedBox(height: 20),
        const Center(child: Text('Aureum Call Intelligence • v0.1.0', style: TextStyle(color: AureumBrand.textMuted, fontSize: 11))),
      ]),
    );
  }
}

class TeamManagementScreen extends StatefulWidget {
  const TeamManagementScreen({required this.controller, super.key});
  final AppController controller;

  @override
  State<TeamManagementScreen> createState() => _TeamManagementScreenState();
}

class _TeamManagementScreenState extends State<TeamManagementScreen> with SingleTickerProviderStateMixin {
  late final TabController tabController;
  List<dynamic> teams = [], employees = [], devices = [];
  bool loading = true;

  @override
  void initState() {
    super.initState();
    tabController = TabController(length: 3, vsync: this);
    _load();
  }

  @override
  void dispose() { tabController.dispose(); super.dispose(); }

  Future<void> _load() async {
    setState(() => loading = true);
    try {
      final r = await Future.wait([widget.controller.api.getTeams(), widget.controller.api.getEmployees(), widget.controller.api.getDevices()]);
      teams = r[0]; employees = r[1]; devices = r[2];
    } catch (_) {}
    if (mounted) setState(() => loading = false);
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('Team management'), bottom: TabBar(controller: tabController, dividerColor: Colors.transparent, tabs: const [Tab(text: 'Teams'), Tab(text: 'Agents'), Tab(text: 'Devices')])),
    body: loading ? const Center(child: CircularProgressIndicator()) : TabBarView(controller: tabController, children: [_teamsList(), _employeesList(), _devicesList()]),
  );

  Widget _teamsList() {
    if (teams.isEmpty) return const EmptyState(icon: Icons.groups_outlined, title: 'No teams', message: 'Create teams from the web dashboard.');
    return ListView.builder(padding: const EdgeInsets.all(16), itemCount: teams.length, itemBuilder: (_, i) {
      final t = teams[i] as Map<String, dynamic>;
      return Padding(padding: const EdgeInsets.only(bottom: 8), child: GlassCard(padding: const EdgeInsets.all(14), child: Row(children: [
        Container(width: 42, height: 42, decoration: BoxDecoration(borderRadius: BorderRadius.circular(12), color: AureumBrand.primarySoft), child: const Icon(Icons.groups_rounded, color: AureumBrand.primaryBright, size: 20)),
        const SizedBox(width: 12),
        Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(t['name'] as String? ?? 'Team', style: const TextStyle(fontWeight: FontWeight.w700)),
          Text('${t['member_count'] ?? 0} members • ${t['manager_name'] ?? 'No manager'}', style: const TextStyle(color: AureumBrand.textSecondary, fontSize: 12)),
        ])),
      ])));
    });
  }

  Widget _employeesList() {
    if (employees.isEmpty) return const EmptyState(icon: Icons.person_outline, title: 'No agents', message: 'Invite from the web dashboard.');
    return ListView.builder(padding: const EdgeInsets.all(16), itemCount: employees.length, itemBuilder: (_, i) {
      final e = employees[i] as Map<String, dynamic>;
      final active = (e['status'] as String?) == 'active';
      return Padding(padding: const EdgeInsets.only(bottom: 8), child: GlassCard(padding: const EdgeInsets.all(14), child: Row(children: [
        CircleAvatar(radius: 20, backgroundColor: AureumBrand.primarySoft, child: Text((e['display_name'] as String? ?? 'A')[0])),
        const SizedBox(width: 12),
        Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(e['display_name'] as String? ?? 'Agent', style: const TextStyle(fontWeight: FontWeight.w700)),
          Text('${e['email'] ?? ''} • ${e['team_name'] ?? 'No team'}', style: const TextStyle(color: AureumBrand.textSecondary, fontSize: 12)),
        ])),
        StatusPill(label: active ? 'Active' : 'Inactive', color: active ? AureumBrand.success : AureumBrand.textMuted, icon: Icons.circle),
      ])));
    });
  }

  Widget _devicesList() {
    if (devices.isEmpty) return const EmptyState(icon: Icons.phone_android, title: 'No devices', message: 'Enroll devices to begin tracking.');
    return ListView.builder(padding: const EdgeInsets.all(16), itemCount: devices.length, itemBuilder: (_, i) {
      final d = devices[i] as Map<String, dynamic>;
      final healthy = d['status'] == 'healthy';
      return Padding(padding: const EdgeInsets.only(bottom: 8), child: GlassCard(padding: const EdgeInsets.all(14), child: Row(children: [
        Container(width: 42, height: 42, decoration: BoxDecoration(borderRadius: BorderRadius.circular(12), color: healthy ? AureumBrand.successSoft : AureumBrand.warningSoft), child: Icon(Icons.phone_android_rounded, color: healthy ? AureumBrand.success : AureumBrand.warning, size: 20)),
        const SizedBox(width: 12),
        Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text('${d['manufacturer'] ?? ''} ${d['device_model'] ?? 'Device'}', style: const TextStyle(fontWeight: FontWeight.w700)),
          Text('Android ${d['android_version'] ?? '?'} • v${d['app_version'] ?? '?'}', style: const TextStyle(color: AureumBrand.textSecondary, fontSize: 12)),
        ])),
        Column(mainAxisAlignment: MainAxisAlignment.center, children: [
          StatusPill(label: healthy ? 'Healthy' : 'Warning', color: healthy ? AureumBrand.success : AureumBrand.warning, icon: healthy ? Icons.check_circle_outline : Icons.warning_amber),
          if (d['battery_level'] != null) Padding(padding: const EdgeInsets.only(top: 4), child: Text('${d['battery_level']}%', style: const TextStyle(color: AureumBrand.textMuted, fontSize: 11))),
        ]),
      ])));
    });
  }
}

class _MenuTile extends StatelessWidget {
  const _MenuTile({required this.icon, required this.title, required this.subtitle, this.onTap});
  final IconData icon;
  final String title;
  final String subtitle;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) => ListTile(
    minTileHeight: 72,
    contentPadding: const EdgeInsets.symmetric(horizontal: 16),
    leading: Container(width: 38, height: 38, decoration: BoxDecoration(borderRadius: BorderRadius.circular(10), color: AureumBrand.surfaceRaised), child: Icon(icon, color: AureumBrand.primaryBright, size: 18)),
    title: Text(title, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 14)),
    subtitle: Text(subtitle, style: const TextStyle(color: AureumBrand.textSecondary, fontSize: 12)),
    trailing: const Icon(Icons.chevron_right_rounded, color: AureumBrand.textMuted, size: 18),
    onTap: onTap,
  );
}
