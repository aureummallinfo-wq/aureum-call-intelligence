import 'package:material_ui/material_ui.dart';

import '../brand/brand_config.dart';
import '../platform/native_bridge.dart';
import 'shared.dart';

class DeviceHealthScreen extends StatelessWidget {
  const DeviceHealthScreen({
    required this.device,
    required this.bridge,
    super.key,
  });

  final DeviceSnapshot device;
  final NativeBridge bridge;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Device health')),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(16, 8, 16, 28),
        children: [
          HealthBanner(
            title: device.callLogPermission
                ? 'Tracking ready'
                : 'Tracking permission required',
            message: device.callLogPermission
                ? 'Completed-call reconciliation is available.'
                : 'Allow call-log access to capture completed business calls.',
            icon: device.callLogPermission
                ? Icons.verified_rounded
                : Icons.error_outline_rounded,
            color: device.callLogPermission
                ? AureumBrand.success
                : AureumBrand.danger,
          ),
          const SizedBox(height: 14),
          _HealthCard(
            title: 'Call-log access',
            status: device.callLogPermission ? 'Healthy' : 'Permission blocked',
            detail: 'Android call log is the source of truth.',
            healthy: device.callLogPermission,
          ),
          _HealthCard(
            title: 'Offline outbox',
            status: device.pendingEvents == 0
                ? 'Up to date'
                : '${device.pendingEvents} pending',
            detail: 'Queued events are retried idempotently after connectivity returns.',
            healthy: device.pendingEvents == 0,
            warning: device.pendingEvents > 0,
          ),
          if (AureumBrand.enterpriseRecorderEnabled)
            _HealthCard(
              title: 'Recorder companion',
              status: device.recorderHealthy
                  ? 'Connected'
                  : device.recorderInstalled
                  ? 'Needs repair'
                  : 'Not installed',
              detail: 'Recording never blocks metadata capture.',
              healthy: device.recorderHealthy,
              warning: device.recorderInstalled && !device.recorderHealthy,
            ),
          _HealthCard(
            title: 'Operating system',
            status: device.androidVersion,
            detail: AureumBrand.enterpriseRecorderEnabled
                ? 'Recording certification belongs to the exact firmware build.'
                : 'Call-log behavior is checked against this Android build.',
            healthy: true,
          ),
          const SizedBox(height: 8),
          if (AureumBrand.enterpriseRecorderEnabled)
            FilledButton.icon(
              onPressed: () => Navigator.of(context).push(
                MaterialPageRoute(
                  builder: (_) => RecorderSetupScreen(bridge: bridge),
                ),
              ),
              icon: const Icon(Icons.graphic_eq_rounded),
              label: const Text('Open recorder setup'),
            ),
        ],
      ),
    );
  }
}

class _HealthCard extends StatelessWidget {
  const _HealthCard({
    required this.title,
    required this.status,
    required this.detail,
    required this.healthy,
    this.warning = false,
  });

  final String title;
  final String status;
  final String detail;
  final bool healthy;
  final bool warning;

  @override
  Widget build(BuildContext context) {
    final color = healthy
        ? AureumBrand.success
        : warning
        ? AureumBrand.warning
        : AureumBrand.danger;
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: Card(
        child: Padding(
          padding: const EdgeInsets.all(15),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Icon(
                healthy
                    ? Icons.check_circle_outline_rounded
                    : Icons.info_outline_rounded,
                color: color,
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      title,
                      style: const TextStyle(fontWeight: FontWeight.w800),
                    ),
                    const SizedBox(height: 3),
                    Text(
                      status,
                      style: TextStyle(
                        color: color,
                        fontWeight: FontWeight.w700,
                        fontSize: 12,
                      ),
                    ),
                    const SizedBox(height: 5),
                    Text(
                      detail,
                      style: const TextStyle(
                        color: AureumBrand.textSecondary,
                        height: 1.4,
                        fontSize: 12,
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class RecorderSetupScreen extends StatefulWidget {
  const RecorderSetupScreen({required this.bridge, super.key});
  final NativeBridge bridge;

  @override
  State<RecorderSetupScreen> createState() => _RecorderSetupScreenState();
}

class _RecorderSetupScreenState extends State<RecorderSetupScreen> {
  int step = 0;
  bool opening = false;

  Future<void> openCompanion() async {
    setState(() => opening = true);
    final opened = await widget.bridge.openRecorderCompanion();
    if (!mounted) return;
    setState(() => opening = false);
    if (!opened) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text(
            'Aureum Recorder companion is not installed on this device.',
          ),
        ),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    final item = _recorderSteps[step];
    return Scaffold(
      appBar: AppBar(title: const Text('Enterprise recorder setup')),
      body: Padding(
        padding: const EdgeInsets.fromLTRB(20, 12, 20, 24),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            const HealthBanner(
              title: 'Company-owned devices only',
              message: 'The recorder uses Android debugging privileges and must be managed and certified.',
              icon: Icons.business_rounded,
              color: AureumBrand.warning,
            ),
            const SizedBox(height: 24),
            Text(
              'Step ${step + 1} of ${_recorderSteps.length}',
              style: const TextStyle(
                color: AureumBrand.gold,
                fontWeight: FontWeight.w700,
              ),
            ),
            const SizedBox(height: 10),
            Icon(item.icon, size: 62, color: AureumBrand.primaryBright),
            const SizedBox(height: 18),
            Text(
              item.title,
              textAlign: TextAlign.center,
              style: const TextStyle(fontSize: 24, fontWeight: FontWeight.w800),
            ),
            const SizedBox(height: 10),
            Text(
              item.body,
              textAlign: TextAlign.center,
              style: const TextStyle(
                color: AureumBrand.textSecondary,
                height: 1.5,
              ),
            ),
            const Spacer(),
            if (step == 1)
              OutlinedButton.icon(
                onPressed: widget.bridge.openWirelessDebugging,
                icon: const Icon(Icons.settings_rounded),
                label: const Text('Open Wireless Debugging'),
              ),
            const SizedBox(height: 10),
            FilledButton.icon(
              onPressed: opening
                  ? null
                  : () async {
                      if (step == 2) await openCompanion();
                      if (step < _recorderSteps.length - 1) {
                        setState(() => step++);
                      } else if (context.mounted) {
                        Navigator.of(context).pop();
                      }
                    },
              icon: opening
                  ? const SizedBox.square(
                      dimension: 18,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    )
                  : const Icon(Icons.arrow_forward_rounded),
              label: Text(
                step == _recorderSteps.length - 1 ? 'Finish' : 'Continue',
              ),
            ),
          ],
        ),
      ),
    );
  }
}

typedef _RecorderStep = ({IconData icon, String title, String body});

const List<_RecorderStep> _recorderSteps = [
  (
    icon: Icons.phonelink_lock_outlined,
    title: 'Confirm managed device',
    body: 'Use only a company-owned Android 12+ phone. Review existing USB debugging authorisations and remove unknown computers.',
  ),
  (
    icon: Icons.developer_mode_rounded,
    title: 'Enable local pairing',
    body: 'Enable Developer Options, USB Debugging and Wireless Debugging. Pairing occurs locally on this phone; no pairing code is uploaded.',
  ),
  (
    icon: Icons.graphic_eq_rounded,
    title: 'Open Aureum Recorder',
    body: 'The private companion starts the shell-level recorder and reports its health back to the CRM experience.',
  ),
  (
    icon: Icons.fact_check_outlined,
    title: 'Complete a test call',
    body: 'Verify that both voices are intelligible. A one-sided or silent result keeps the device uncertified and metadata-only.',
  ),
];
