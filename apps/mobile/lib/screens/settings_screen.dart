import 'package:material_ui/material_ui.dart';

import '../app.dart';
import '../brand/brand_config.dart';
import 'shared.dart';

class SettingsScreen extends StatefulWidget {
  const SettingsScreen({required this.controller, super.key});
  final AppController controller;

  @override
  State<SettingsScreen> createState() => _SettingsScreenState();
}

class _SettingsScreenState extends State<SettingsScreen> {
  Map<String, dynamic>? settings;
  bool loading = true;
  String? error;

  bool autoSync = true;
  bool recordingEnabled = false;
  String retentionDays = '90';
  String webhookUrl = '';

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final s = await widget.controller.api.getTenantSettings();
      setState(() {
        settings = s;
        autoSync = s['autoSync'] ?? true;
        recordingEnabled = s['recordingEnabled'] == true;
        retentionDays = (s['retentionDays'] ?? 90).toString();
        webhookUrl = s['defaultWebhookUrl'] ?? '';
        loading = false;
      });
    } catch (e) {
      setState(() { error = e.toString(); loading = false; });
    }
  }

  Future<void> _save() async {
    setState(() => loading = true);
    try {
      await widget.controller.api.updateTenantSettings({
        'autoSync': autoSync,
        'recordingEnabled': recordingEnabled,
        'retentionDays': int.tryParse(retentionDays) ?? 90,
        'defaultWebhookUrl': webhookUrl.isEmpty ? null : webhookUrl,
      });
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Settings saved'), backgroundColor: AureumBrand.success),
        );
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Failed to save: $e'), backgroundColor: AureumBrand.danger),
        );
      }
    }
    setState(() => loading = false);
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('Settings'),
        actions: [
          TextButton(
            onPressed: loading ? null : _save,
            child: const Text('Save', style: TextStyle(fontWeight: FontWeight.w700)),
          ),
        ],
      ),
      body: loading && settings == null
          ? const Center(child: CircularProgressIndicator())
          : ListView(padding: const EdgeInsets.fromLTRB(16, 8, 16, 32), children: [
              if (error != null)
                Padding(
                  padding: const EdgeInsets.only(bottom: 16),
                  child: Text(error!, style: const TextStyle(color: AureumBrand.danger)),
                ),

              const _SectionHeader(title: 'Workspace sync & recording policy'),
              GlassCard(
                padding: EdgeInsets.zero,
                child: Column(children: [
                  SwitchListTile(
                    title: const Text('Auto-sync calls', style: TextStyle(fontSize: 15, fontWeight: FontWeight.w600)),
                    subtitle: const Text('Workspace policy. Device sync requires an active pairing.', style: TextStyle(fontSize: 12, color: AureumBrand.textSecondary)),
                    value: autoSync,
                    onChanged: (v) => setState(() => autoSync = v),
                    activeThumbColor: AureumBrand.primaryBright,
                  ),
                  Divider(height: 1, color: AureumBrand.border.withValues(alpha: .3)),
                  SwitchListTile(
                    title: const Text('Workspace recording policy', style: TextStyle(fontSize: 15, fontWeight: FontWeight.w600)),
                    subtitle: Text('This cannot enable recording on a phone. This phone: ${widget.controller.device.recordingEnabled ? 'audio consent enabled' : 'metadata only'}. To change device consent, sign out and pair again.', style: const TextStyle(fontSize: 12, color: AureumBrand.textSecondary)),
                    value: recordingEnabled,
                    onChanged: (v) => setState(() => recordingEnabled = v),
                    activeThumbColor: AureumBrand.primaryBright,
                  ),
                ]),
              ),

              const SizedBox(height: 20),
              const _SectionHeader(title: 'Data Retention'),
              GlassCard(
                padding: const EdgeInsets.all(16),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  const Text('Recording retention (days)', style: TextStyle(fontSize: 14, fontWeight: FontWeight.w600)),
                  const SizedBox(height: 8),
                  Row(children: [
                    for (final d in ['30', '60', '90', '180', '365'])
                      Padding(
                        padding: const EdgeInsets.only(right: 8),
                        child: ChoiceChip(
                          label: Text(d),
                          selected: retentionDays == d,
                          onSelected: (v) { if (v) setState(() => retentionDays = d); },
                          selectedColor: AureumBrand.primarySoft,
                          labelStyle: TextStyle(
                            color: retentionDays == d ? AureumBrand.primaryBright : AureumBrand.textSecondary,
                            fontWeight: FontWeight.w600,
                            fontSize: 13,
                          ),
                        ),
                      ),
                  ]),
                ]),
              ),

              const SizedBox(height: 20),
              const _SectionHeader(title: 'Webhook'),
              GlassCard(
                padding: const EdgeInsets.all(16),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  const Text('Default webhook URL', style: TextStyle(fontSize: 14, fontWeight: FontWeight.w600)),
                  const SizedBox(height: 8),
                  TextFormField(
                    initialValue: webhookUrl,
                    onChanged: (v) => webhookUrl = v,
                    decoration: const InputDecoration(
                      hintText: 'https://your-crm.com/webhook',
                      prefixIcon: Icon(Icons.link_rounded, size: 20),
                    ),
                    keyboardType: TextInputType.url,
                  ),
                  const SizedBox(height: 8),
                  const Text('Call events will be sent to this URL in real time.', style: TextStyle(fontSize: 12, color: AureumBrand.textMuted)),
                ]),
              ),

              const SizedBox(height: 20),
              const _SectionHeader(title: 'Account'),
              GlassCard(
                padding: const EdgeInsets.all(16),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  _InfoRow(label: 'Email', value: widget.controller.authStore.email ?? '—'),
                  const SizedBox(height: 8),
                  _InfoRow(label: 'Role', value: widget.controller.authStore.role ?? '—'),
                  const SizedBox(height: 8),
                  _InfoRow(label: 'Tenant', value: widget.controller.authStore.tenantId ?? '—'),
                ]),
              ),
            ]),
    );
  }
}

class _SectionHeader extends StatelessWidget {
  const _SectionHeader({required this.title});
  final String title;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(bottom: 10, left: 4),
    child: Text(title, style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w700, color: AureumBrand.textMuted, letterSpacing: .5)),
  );
}

class _InfoRow extends StatelessWidget {
  const _InfoRow({required this.label, required this.value});
  final String label;
  final String value;

  @override
  Widget build(BuildContext context) => Row(
    mainAxisAlignment: MainAxisAlignment.spaceBetween,
    children: [
      Text(label, style: const TextStyle(fontSize: 14, color: AureumBrand.textSecondary)),
      Flexible(child: Text(value, style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w600), overflow: TextOverflow.ellipsis)),
    ],
  );
}
