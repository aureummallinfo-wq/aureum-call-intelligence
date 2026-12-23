import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';

import '../models/call_record.dart';

class DeviceSnapshot {
  const DeviceSnapshot({
    required this.callLogPermission,
    required this.recorderInstalled,
    required this.recorderHealthy,
    required this.androidVersion,
    required this.pendingEvents,
    this.recordingTier = 'UNKNOWN',
    this.accessibilityEnabled = false,
    this.micPermission = false,
  });

  final bool callLogPermission;
  final bool recorderInstalled;
  final bool recorderHealthy;
  final String androidVersion;
  final int pendingEvents;
  final String recordingTier;
  final bool accessibilityEnabled;
  final bool micPermission;

  factory DeviceSnapshot.demo() => const DeviceSnapshot(
    callLogPermission: true,
    recorderInstalled: true,
    recorderHealthy: true,
    androidVersion: 'Android device',
    pendingEvents: 1,
    recordingTier: 'ENTERPRISE',
    accessibilityEnabled: true,
    micPermission: true,
  );

  factory DeviceSnapshot.unavailable() => const DeviceSnapshot(
    callLogPermission: false,
    recorderInstalled: false,
    recorderHealthy: false,
    androidVersion: 'Native bridge unavailable',
    pendingEvents: 0,
  );

  factory DeviceSnapshot.fromMap(Map<Object?, Object?> map) => DeviceSnapshot(
    callLogPermission: map['callLogPermission'] == true,
    recorderInstalled: map['recorderInstalled'] == true,
    recorderHealthy: map['recorderHealthy'] == true,
    androidVersion: map['androidVersion']?.toString() ?? 'Unknown',
    pendingEvents: (map['pendingEvents'] as num?)?.toInt() ?? 0,
    recordingTier: map['recordingTier']?.toString() ?? 'UNKNOWN',
    accessibilityEnabled: map['accessibilityEnabled'] == true,
    micPermission: map['micPermission'] == true,
  );
}

class RecordingCapability {
  const RecordingCapability({
    required this.tier,
    required this.audioSource,
    required this.accessibilityEnabled,
    required this.micPermission,
    required this.storageSizeBytes,
    required this.pendingUploads,
  });

  final String tier;
  final String audioSource;
  final bool accessibilityEnabled;
  final bool micPermission;
  final int storageSizeBytes;
  final int pendingUploads;

  bool get isReady => micPermission && (tier == 'ENTERPRISE' || accessibilityEnabled);

  factory RecordingCapability.fromMap(Map<Object?, Object?> map) =>
      RecordingCapability(
        tier: map['tier']?.toString() ?? 'UNKNOWN',
        audioSource: map['audioSource']?.toString() ?? '',
        accessibilityEnabled: map['accessibilityEnabled'] == true,
        micPermission: map['micPermission'] == true,
        storageSizeBytes: (map['storageSizeBytes'] as num?)?.toInt() ?? 0,
        pendingUploads: (map['pendingUploads'] as num?)?.toInt() ?? 0,
      );
}

class NativeBridge {
  const NativeBridge();

  static const _channel = MethodChannel('com.aureum.calltracking/native');

  Future<DeviceSnapshot> deviceSnapshot() async {
    try {
      final map = await _channel.invokeMapMethod<Object?, Object?>(
        'getDeviceSnapshot',
      );
      return map == null ? _fallbackSnapshot() : DeviceSnapshot.fromMap(map);
    } on MissingPluginException {
      return _fallbackSnapshot();
    } on PlatformException {
      return _fallbackSnapshot();
    }
  }

  Future<List<CallRecord>> recentCalls() async {
    try {
      final rows = await _channel.invokeListMethod<Object?>('getRecentCalls');
      final calls = (rows ?? const [])
          .whereType<Map<Object?, Object?>>()
          .map(CallRecord.fromMap)
          .toList();
      return calls;
    } on MissingPluginException {
      return _fallbackCalls();
    } on PlatformException {
      return _fallbackCalls();
    }
  }

  Future<bool> requestCallPermissions() async {
    try {
      return await _channel.invokeMethod<bool>('requestCallPermissions') ??
          false;
    } on MissingPluginException {
      return false;
    } on PlatformException {
      return false;
    }
  }

  Future<bool> openRecorderCompanion() async {
    try {
      return await _channel.invokeMethod<bool>('openRecorderCompanion') ??
          false;
    } on MissingPluginException {
      return false;
    } on PlatformException {
      return false;
    }
  }

  Future<void> openWirelessDebugging() async {
    try {
      await _channel.invokeMethod<void>('openWirelessDebugging');
    } on MissingPluginException {
      return;
    } on PlatformException {
      return;
    }
  }

  Future<Map<String, dynamic>?> enrollDevice({
    required String baseUrl,
    required String tenantSlug,
    required String enrollmentCode,
  }) async {
    try {
      final result = await _channel.invokeMapMethod<String, dynamic>(
        'enrollDevice',
        {
          'baseUrl': baseUrl,
          'tenantSlug': tenantSlug,
          'enrollmentCode': enrollmentCode,
        },
      );
      return result;
    } on MissingPluginException {
      return null;
    } on PlatformException catch (e) {
      return {'error': e.message};
    }
  }

  Future<bool> triggerSync() async {
    try {
      return await _channel.invokeMethod<bool>('triggerSync') ?? false;
    } on MissingPluginException {
      return false;
    } on PlatformException {
      return false;
    }
  }

  Future<bool> isEnrolled() async {
    try {
      return await _channel.invokeMethod<bool>('isEnrolled') ?? false;
    } on MissingPluginException {
      return kDebugMode;
    } on PlatformException {
      return false;
    }
  }

  Future<RecordingCapability?> getRecordingCapability() async {
    try {
      final map = await _channel.invokeMapMethod<Object?, Object?>(
        'getRecordingCapability',
      );
      return map == null ? null : RecordingCapability.fromMap(map);
    } on MissingPluginException {
      return null;
    } on PlatformException {
      return null;
    }
  }

  Future<String?> getRecordingFilePath(int callLogId) async {
    try {
      return await _channel.invokeMethod<String>(
        'getRecordingFilePath',
        {'callLogId': callLogId},
      );
    } on MissingPluginException {
      return null;
    } on PlatformException {
      return null;
    }
  }

  Future<bool> requestRecordingPermissions() async {
    try {
      return await _channel.invokeMethod<bool>('requestRecordingPermissions') ??
          false;
    } on MissingPluginException {
      return false;
    } on PlatformException {
      return false;
    }
  }

  Future<bool> isAccessibilityEnabled() async {
    try {
      return await _channel.invokeMethod<bool>('isAccessibilityEnabled') ??
          false;
    } on MissingPluginException {
      return false;
    } on PlatformException {
      return false;
    }
  }

  DeviceSnapshot _fallbackSnapshot() =>
      kDebugMode ? DeviceSnapshot.demo() : DeviceSnapshot.unavailable();

  List<CallRecord> _fallbackCalls() => kDebugMode ? demoCalls() : const [];
}
