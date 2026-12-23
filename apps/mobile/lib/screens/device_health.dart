import 'package:material_ui/material_ui.dart';

import '../brand/brand_config.dart';
import '../platform/native_bridge.dart';
import 'shared.dart';

class DeviceHealthScreen extends StatelessWidget {
  const DeviceHealthScreen({required this.device, super.key});
  final DeviceSnapshot device;

  @override
  Widget build(BuildContext context) {
    final ready = device.enrolled && device.callLogPermission;
    return Scaffold(
      appBar: AppBar(title: const Text('Device health')),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(16, 8, 16, 28),
        children: [
          HealthBanner(
            title: ready ? 'Tracking paired' : 'Tracking unavailable',
            message: ready
                ? 'New completed business-call metadata can be collected on this phone.'
                : 'Pair this phone and grant call-log access before tracking.',
            icon: ready ? Icons.verified_rounded : Icons.error_outline_rounded,
            color: ready ? AureumBrand.success : AureumBrand.warning,
          ),
          const SizedBox(height: 14),
          _HealthCard(
            title: 'Device pairing',
            status: device.enrolled ? 'Paired' : 'Not verified',
            detail:
                'Only this account’s paired device can report its local calls.',
            healthy: device.enrolled,
          ),
          _HealthCard(
            title: 'Call-log access',
            status: device.callLogPermission ? 'Granted' : 'Permission blocked',
            detail: 'Call metadata is collected prospectively from this dedicated business phone.',
            healthy: ready,
          ),
          _HealthCard(
            title: 'Offline outbox',
            status: device.pendingEvents == 0
                ? 'No queued events reported'
                : '${device.pendingEvents} pending',
            detail: device.lastSyncAt == null
                ? 'No server acknowledgement reported yet.'
                : 'Last server acknowledgement: ${device.lastSyncAt!.toLocal()}.',
            healthy:
                device.enrolled &&
                device.pendingEvents == 0 &&
                device.lastSyncAt != null,
            warning: true,
          ),
          _HealthCard(
            title: 'Call audio',
            status: device.recordingEnabled
                ? 'Enabled for this phone'
                : 'Metadata only',
            detail: device.recordingEnabled
                ? 'Actual audio capture depends on supported firmware and required participant consent.'
                : 'Audio capture requires separate consent and a supported managed device. It is not enabled by call-log access.',
            healthy: false,
            warning: true,
          ),
          _HealthCard(
            title: 'Operating system',
            status: device.androidVersion,
            detail: 'Recording support must be validated for the exact managed device and firmware.',
            healthy: device.enrolled,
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
