import 'dart:convert';

import 'package:aureum_call_intelligence/app.dart';
import 'package:aureum_call_intelligence/data/api_client.dart';
import 'package:aureum_call_intelligence/data/auth_store.dart';
import 'package:aureum_call_intelligence/platform/native_bridge.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';

const tenantId = 'tenant-test';
const userId = 'employee-test';
const deviceId = 'device-test';
const code = 'ABC-DEF-123-456';
const channel = MethodChannel('com.aureum.calltracking/native');

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final messenger =
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
  late AppController controller;
  late AuthStore store;
  late List<MethodCall> nativeCalls;
  late bool paired;
  late bool permission;
  late bool acceptPair;
  late bool snapshotMatches;
  late bool pauseAllowed;
  late bool rejectRefresh;
  late List<http.Request> apiCalls;

  setUp(() async {
    SharedPreferences.setMockInitialValues({});
    store = AuthStore();
    nativeCalls = [];
    apiCalls = [];
    paired = false;
    permission = true;
    acceptPair = true;
    snapshotMatches = true;
    pauseAllowed = true;
    rejectRefresh = false;
    messenger.setMockMethodCallHandler(channel, (call) async {
      nativeCalls.add(call);
      final args = call.arguments;
      bool scoped() =>
          args is Map &&
          args['expectedTenantId'] == tenantId &&
          args['userId'] == userId;
      switch (call.method) {
        case 'isEnrolled':
          return scoped() && paired;
        case 'pauseEnrollment':
          if (!pauseAllowed) return false;
          paired = false;
          return true;
        case 'requestCallPermissions':
          return permission;
        case 'requestRecordingPermissions':
          return false;
        case 'enrollDevice':
          if (!scoped() || !acceptPair)
            return {'enrolled': false, 'error': 'secret not to be shown'};
          expect(args['accessToken'], 'current-test-token');
          expect(args['baseUrl'], 'https://api.aureummall.info');
          expect(args['tenantSlug'], 'test-company');
          expect(args['enrollmentCode'], code);
          expect(args['allowRecording'], false);
          paired = true;
          return {
            'enrolled': true,
            'deviceId': deviceId,
            'recordingEnabled': false,
          };
        case 'getDeviceSnapshot':
          return {
            'enrolled': scoped() && paired,
            'deviceId': snapshotMatches ? deviceId : 'wrong-device',
            'recordingEnabled': false,
            'callLogPermission': true,
            'pendingEvents': 0,
          };
        case 'getRecentCalls':
          expect(scoped(), true);
          return <Map<String, dynamic>>[];
        case 'triggerSync':
          return scoped() && paired;
        default:
          return null;
      }
    });
    final api = ApiClient(
      baseUrl: 'https://api.aureummall.info',
      authStore: store,
      client: MockClient((request) async {
        apiCalls.add(request);
        if (request.url.path == '/v1/auth/login') {
          return http.Response(
            jsonEncode({
              'accessToken': 'test-access-token',
              'refreshToken': 'test-refresh-token',
              'user': {
                'id': userId,
                'email': 'agent@example.test',
                'displayName': 'Test Agent',
              },
              'tenant': {
                'id': tenantId,
                'slug': 'test-company',
                'name': 'Test Company',
              },
              'membership': {
                'tenantId': tenantId,
                'id': 'membership-test',
                'role': 'agent',
              },
            }),
            200,
          );
        }
        if (request.url.path == '/v1/auth/refresh') {
          return rejectRefresh
              ? http.Response('{}', 401)
              : http.Response(
                  '{"accessToken":"current-test-token","refreshToken":"new-test-refresh"}',
                  200,
                );
        }
        if (request.url.path == '/v1/auth/logout')
          return http.Response('{}', 200);
        throw StateError('Unexpected test API request');
      }),
    );
    controller = AppController(authStore: store, apiClient: api);
    await controller.boot();
  });

  tearDown(() {
    messenger.setMockMethodCallHandler(channel, null);
    controller.dispose();
    store.dispose();
  });

  Future<void> signInAndConsent() async {
    expect(
      await controller.signIn('agent@example.test', 'fake-test-password'),
      true,
    );
    expect(controller.stage, AppStage.disclosure);
    controller.acceptDisclosure(false);
    expect(controller.stage, AppStage.enrollment);
  }

  test('legacy cached user tokens are wiped, not reused', () async {
    SharedPreferences.setMockInitialValues({
      'access_token': 'legacy',
      'refresh_token': 'legacy',
      'tenant_id': 'other',
    });
    final cleanStore = AuthStore();
    await cleanStore.load();
    final prefs = await SharedPreferences.getInstance();
    expect(cleanStore.isLoggedIn, false);
    expect(prefs.containsKey('access_token'), false);
    expect(prefs.containsKey('refresh_token'), false);
    expect(prefs.containsKey('tenant_id'), false);
    cleanStore.dispose();
    expect(nativeCalls, isEmpty);
  });

  test(
    'login without a native pairing requires consent and an accepted code',
    () async {
      expect(controller.stage, AppStage.login);
      expect(await controller.enrollDevice(code), false);
      expect(
        await controller.signIn('agent@example.test', 'fake-test-password'),
        true,
      );
      expect(controller.stage, AppStage.disclosure);
      expect(await controller.enrollDevice(code), false);
      controller.acceptDisclosure(false);
      expect(await controller.enrollDevice('invalid'), false);
      expect(
        nativeCalls.where((call) => call.method == 'enrollDevice'),
        isEmpty,
      );
      expect(await controller.enrollDevice(code.toLowerCase()), true);
      expect(controller.stage, AppStage.ready);
      expect(controller.device.deviceId, deviceId);
      expect(controller.device.recordingEnabled, false);
      expect(controller.calls, isEmpty);
      expect(controller.device.lastSyncAt, isNull);
      expect(await controller.triggerSync(), true);
      expect(controller.device.lastSyncAt, isNull);
      expect(
        apiCalls.where((r) => r.url.path == '/v1/auth/refresh'),
        hasLength(1),
      );
      final prefs = await SharedPreferences.getInstance();
      expect(prefs.getKeys(), isEmpty);
    },
  );

  test('permission denial does not redeem enrollment code', () async {
    await signInAndConsent();
    permission = false;
    expect(await controller.enrollDevice(code), false);
    expect(controller.stage, AppStage.enrollment);
    expect(controller.errorMessage, contains('Call-log permission'));
    expect(nativeCalls.where((call) => call.method == 'enrollDevice'), isEmpty);
  });

  test(
    'a prior consented pairing is only displayed after same-scope sign-in',
    () async {
      paired = true;
      expect(controller.stage, AppStage.login);
      expect(controller.device.enrolled, false);
      expect(
        await controller.signIn('agent@example.test', 'fake-test-password'),
        true,
      );
      expect(controller.stage, AppStage.ready);
      expect(controller.device.deviceId, deviceId);
      expect(
        nativeCalls.where((call) => call.method == 'enrollDevice'),
        isEmpty,
      );
      expect(
        nativeCalls.where((call) => call.method == 'pauseEnrollment'),
        isEmpty,
      );
    },
  );

  test(
    'rejected code cannot advance to ready or disclose provider error',
    () async {
      await signInAndConsent();
      acceptPair = false;
      expect(await controller.enrollDevice(code), false);
      expect(controller.stage, AppStage.enrollment);
      expect(controller.errorMessage, isNot(contains('secret')));
      expect(controller.device.enrolled, false);
      expect(controller.calls, isEmpty);
    },
  );

  test('unverified device identity pauses pairing', () async {
    await signInAndConsent();
    snapshotMatches = false;
    expect(await controller.enrollDevice(code), false);
    expect(controller.stage, AppStage.enrollment);
    expect(paired, false);
    expect(controller.device.enrolled, false);
  });

  test('revoked session is never sent to native enrollment', () async {
    await signInAndConsent();
    rejectRefresh = true;
    expect(await controller.enrollDevice(code), false);
    await Future<void>.delayed(Duration.zero);
    expect(nativeCalls.where((call) => call.method == 'enrollDevice'), isEmpty);
    expect(controller.stage, AppStage.login);
    expect(store.isLoggedIn, false);
  });

  test(
    'sign-out requires native pause and clears local session/calls',
    () async {
      await signInAndConsent();
      expect(await controller.enrollDevice(code), true);
      pauseAllowed = false;
      await controller.signOut();
      expect(controller.stage, AppStage.ready);
      expect(controller.errorMessage, contains('pause could not be confirmed'));
      pauseAllowed = true;
      await controller.signOut();
      expect(controller.stage, AppStage.login);
      expect(controller.device.enrolled, false);
      expect(controller.calls, isEmpty);
      expect(store.isLoggedIn, false);
      expect(paired, false);
    },
  );

  test('native snapshot is unpaired when native channel is absent', () async {
    messenger.setMockMethodCallHandler(channel, null);
    final bridge = const NativeBridge();
    final snapshot = await bridge.deviceSnapshot(
      expectedTenantId: tenantId,
      userId: userId,
    );
    expect(snapshot.enrolled, false);
    expect(snapshot.lastSyncAt, isNull);
    expect(
      await bridge.isEnrolled(expectedTenantId: tenantId, userId: userId),
      false,
    );
  });
}
