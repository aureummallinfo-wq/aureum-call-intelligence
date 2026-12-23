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
    this.enrolled = false,
    this.deviceId,
    this.recordingEnabled = false,
    this.lastSyncAt,
  });

  final bool callLogPermission;
  final bool recorderInstalled;
  final bool recorderHealthy;
  final String androidVersion;
  final int pendingEvents;
  final String recordingTier;
  final bool accessibilityEnabled;
  final bool micPermission;
  final bool enrolled;
  final String? deviceId;
  final bool recordingEnabled;
  final DateTime? lastSyncAt;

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
    enrolled: map['enrolled'] == true,
    deviceId: map['deviceId']?.toString(),
    recordingEnabled: map['recordingEnabled'] == true,
    lastSyncAt: map['lastSyncAt'] is num
        ? DateTime.fromMillisecondsSinceEpoch(
            (map['lastSyncAt'] as num).toInt(),
          )
        : DateTime.tryParse(map['lastSyncAt']?.toString() ?? ''),
  );
}

class DeviceEnrollmentResult {
  const DeviceEnrollmentResult.failed([
    this.error = 'Device pairing failed. Try again with a valid code.',
  ]) : enrolled = false,
       deviceId = null,
       recordingEnabled = false;

  const DeviceEnrollmentResult.success({
    required String deviceId,
    required this.recordingEnabled,
  }) : enrolled = true,
       error = null,
       deviceId = deviceId;

  final bool enrolled;
  final String? deviceId;
  final bool recordingEnabled;
  final String? error;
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

  // Permission or companion installation is not proof of certified recording.
  // Never treat Accessibility access as authorisation for audio capture.
  bool get isReady => micPermission && tier == 'ENTERPRISE';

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

  static Map<String, String> _scope(String expectedTenantId, String userId) => {
    'expectedTenantId': expectedTenantId,
    'userId': userId,
  };

  Future<DeviceSnapshot> deviceSnapshot({
    required String expectedTenantId,
    required String userId,
  }) async {
    try {
      final map = await _channel.invokeMapMethod<Object?, Object?>(
        'getDeviceSnapshot',
        _scope(expectedTenantId, userId),
      );
      return map == null
          ? DeviceSnapshot.unavailable()
          : DeviceSnapshot.fromMap(map);
    } on MissingPluginException {
      return DeviceSnapshot.unavailable();
    } on PlatformException {
      return DeviceSnapshot.unavailable();
    }
  }

  Future<List<CallRecord>> recentCalls({
    required String expectedTenantId,
    required String userId,
  }) async {
    try {
      final rows = await _channel.invokeListMethod<Object?>(
        'getRecentCalls',
        _scope(expectedTenantId, userId),
      );
      final calls = (rows ?? const [])
          .whereType<Map<Object?, Object?>>()
          .map(CallRecord.fromMap)
          .toList();
      return calls;
    } on MissingPluginException {
      return const [];
    } on PlatformException {
      return const [];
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

  Future<DeviceEnrollmentResult> enrollDevice({
    required String baseUrl,
    required String tenantSlug,
    required String enrollmentCode,
    required String accessToken,
    required String expectedTenantId,
    required String userId,
    required bool allowRecording,
  }) async {
    try {
      final result = await _channel.invokeMapMethod<String, dynamic>(
        'enrollDevice',
        {
          'baseUrl': baseUrl,
          'tenantSlug': tenantSlug,
          'enrollmentCode': enrollmentCode,
          'accessToken': accessToken,
          ..._scope(expectedTenantId, userId),
          'allowRecording': allowRecording,
        },
      );
      final id = result?['deviceId'];
      if (result?['enrolled'] == true && id is String && id.isNotEmpty) {
        return DeviceEnrollmentResult.success(
          deviceId: id,
          recordingEnabled:
              allowRecording && result?['recordingEnabled'] == true,
        );
      }
      // Native/provider error bodies can contain identifiers or credentials.
      // Do not surface or log them verbatim.
      return const DeviceEnrollmentResult.failed(
        'Pairing failed. Confirm the code belongs to this account and has not expired.',
      );
    } on MissingPluginException {
      return const DeviceEnrollmentResult.failed(
        'Android device pairing is not available on this build.',
      );
    } on PlatformException {
      return const DeviceEnrollmentResult.failed(
        'Device pairing failed. Check the network and permissions.',
      );
    }
  }

  Future<bool> triggerSync({
    required String expectedTenantId,
    required String userId,
  }) async {
    try {
      return await _channel.invokeMethod<bool>(
            'triggerSync',
            _scope(expectedTenantId, userId),
          ) ??
          false;
    } on MissingPluginException {
      return false;
    } on PlatformException {
      return false;
    }
  }

  Future<bool> isEnrolled({
    required String expectedTenantId,
    required String userId,
  }) async {
    try {
      return await _channel.invokeMethod<bool>(
            'isEnrolled',
            _scope(expectedTenantId, userId),
          ) ??
          false;
    } on MissingPluginException {
      return false;
    } on PlatformException {
      return false;
    }
  }

  Future<bool> pauseEnrollment() async {
    try {
      return await _channel.invokeMethod<bool>('pauseEnrollment') ?? false;
    } on MissingPluginException {
      return false;
    } on PlatformException {
      return false;
    }
  }

  Future<RecordingCapability?> getRecordingCapability({
    String? expectedTenantId,
    String? userId,
  }) async {
    try {
      final map = await _channel.invokeMapMethod<Object?, Object?>(
        'getRecordingCapability',
        expectedTenantId != null && userId != null
            ? _scope(expectedTenantId, userId)
            : null,
      );
      return map == null ? null : RecordingCapability.fromMap(map);
    } on MissingPluginException {
      return null;
    } on PlatformException {
      return null;
    }
  }

  Future<String?> getRecordingFilePath(
    int callLogId, {
    required String expectedTenantId,
    required String userId,
  }) async {
    try {
      return await _channel.invokeMethod<String>('getRecordingFilePath', {
        'callLogId': callLogId,
        ..._scope(expectedTenantId, userId),
      });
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
}
