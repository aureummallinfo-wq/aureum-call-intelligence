import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:material_ui/material_ui.dart';

import 'brand/brand_config.dart';
import 'data/api_client.dart';
import 'data/auth_store.dart';
import 'models/call_record.dart';
import 'platform/native_bridge.dart';
import 'screens/main_shell.dart';
import 'screens/onboarding.dart'
    show LoginScreen, SignupScreen, DisclosureScreen, EnrollmentScreen;

enum AppStage { loading, login, signup, disclosure, enrollment, ready }

class AppController extends ChangeNotifier {
  AppController({
    this.bridge = const NativeBridge(),
    AuthStore? authStore,
    ApiClient? apiClient,
  }) : authStore = authStore ?? apiClient?.authStore ?? AuthStore() {
    api =
        apiClient ??
        ApiClient(baseUrl: _defaultBaseUrl, authStore: this.authStore);
    this.authStore.addListener(_onSessionChanged);
  }

  final NativeBridge bridge;
  final AuthStore authStore;
  late final ApiClient api;
  bool _endingSession = false;
  bool _disposed = false;
  bool _metadataConsent = false;
  bool _allowRecording = false;

  AppStage stage = AppStage.loading;
  bool loading = false;
  String employeeName = 'Sales Agent';
  String workspace = '';
  DeviceSnapshot device = DeviceSnapshot.unavailable();
  List<CallRecord> calls = const [];

  Map<String, dynamic>? dashboardData;
  String? errorMessage;

  static const _defaultBaseUrl = 'https://api.aureummall.info';
  static final enrollmentCodePattern = RegExp(
    r'^[A-F0-9]{3}(?:-[A-F0-9]{3}){3}$',
  );

  bool _sameSession(String tenant, String user) =>
      !_disposed &&
      !_endingSession &&
      authStore.isLoggedIn &&
      authStore.tenantId == tenant &&
      authStore.userId == user;

  void _notify() {
    if (!_disposed) notifyListeners();
  }

  void _resetDevice() {
    device = DeviceSnapshot.unavailable();
    calls = const [];
    dashboardData = null;
    _metadataConsent = false;
    _allowRecording = false;
  }

  void _onSessionChanged() {
    if (!_endingSession &&
        !_disposed &&
        !authStore.isLoggedIn &&
        (stage == AppStage.ready ||
            stage == AppStage.enrollment ||
            stage == AppStage.disclosure)) {
      unawaited(_sessionExpired());
    }
  }

  Future<void> _sessionExpired() async {
    _endingSession = true;
    _resetDevice();
    stage = AppStage.loading;
    _notify();
    final stopped = await bridge.pauseEnrollment();
    _endingSession = false;
    stage = AppStage.login;
    loading = false;
    errorMessage = stopped
        ? 'Your session ended. Sign in and pair this device again.'
        : 'Your session ended. Device pause could not be confirmed; revoke its pairing in the dashboard.';
    _notify();
  }

  Future<void> boot() async {
    await authStore.load();
    if (_disposed) return;
    if (authStore.isLoggedIn) {
      await _routeAuthenticated();
    } else {
      // A prior, explicitly consented native pairing may keep collecting.
      // Never expose its records or resume the UI before the same user signs in.
      stage = AppStage.login;
      _notify();
    }
  }

  Future<void> _routeAuthenticated() async {
    employeeName = authStore.displayName?.isNotEmpty == true
        ? authStore.displayName!
        : 'Sales Agent';
    workspace = authStore.tenantName ?? '';
    final tenant = authStore.tenantId!;
    final user = authStore.userId!;
    final paired = await bridge.isEnrolled(
      expectedTenantId: tenant,
      userId: user,
    );
    if (!_sameSession(tenant, user)) return;
    if (paired) {
      stage = AppStage.ready;
      await initialize();
      return;
    }
    final stopped = await bridge.pauseEnrollment();
    if (!_sameSession(tenant, user)) return;
    _resetDevice();
    loading = false;
    stage = AppStage.disclosure;
    if (!stopped) {
      errorMessage = 'Prior device pairing could not be paused. Revoke this phone in the dashboard before retrying.';
    }
    _notify();
  }

  Future<void> initialize() async {
    if (stage != AppStage.ready || !authStore.isLoggedIn || _endingSession)
      return;
    final tenant = authStore.tenantId!;
    final user = authStore.userId!;
    loading = true;
    _notify();
    try {
      final paired = await bridge.isEnrolled(
        expectedTenantId: tenant,
        userId: user,
      );
      if (!_sameSession(tenant, user)) return;
      final snapshot = paired
          ? await bridge.deviceSnapshot(expectedTenantId: tenant, userId: user)
          : DeviceSnapshot.unavailable();
      if (!_sameSession(tenant, user)) return;
      if (!snapshot.enrolled || snapshot.deviceId == null) {
        await bridge.pauseEnrollment();
        if (!_sameSession(tenant, user)) return;
        _resetDevice();
        stage = AppStage.disclosure;
        errorMessage = 'Pairing could not be verified. Pair this device again before tracking.';
        return;
      }
      final recent = await bridge.recentCalls(
        expectedTenantId: tenant,
        userId: user,
      );
      if (!_sameSession(tenant, user)) return;
      Map<String, dynamic>? dashboard;
      if (['owner', 'admin', 'manager'].contains(authStore.role)) {
        try {
          dashboard = await api.getDashboard();
        } catch (_) {}
      }
      if (!_sameSession(tenant, user)) return;
      device = snapshot;
      calls = recent;
      dashboardData = dashboard;
      errorMessage = null;
    } catch (_) {
      if (_sameSession(tenant, user)) {
        _resetDevice();
        errorMessage = 'Unable to verify device state. Pull down to retry.';
      }
    } finally {
      if (_sameSession(tenant, user)) {
        loading = false;
        _notify();
      }
    }
  }

  Future<bool> signUp(
    String email,
    String password,
    String displayName,
    String companyName,
    String slug,
  ) async {
    if (loading) return false;
    loading = true;
    errorMessage = null;
    _notify();
    try {
      await api.signup(
        email: email,
        password: password,
        displayName: displayName,
        companyName: companyName,
        slug: slug,
      );
      await _routeAuthenticated();
      return true;
    } on ApiException catch (e) {
      errorMessage = e.message;
      return false;
    } catch (_) {
      errorMessage = 'Signup failed. Check your network.';
      return false;
    } finally {
      loading = false;
      _notify();
    }
  }

  Future<bool> signIn(String email, String password) async {
    if (loading) return false;
    loading = true;
    errorMessage = null;
    _notify();
    try {
      await api.login(email, password);
      await _routeAuthenticated();
      return true;
    } on ApiException catch (e) {
      errorMessage = e.message;
      return false;
    } catch (_) {
      errorMessage = 'Connection failed. Check your network.';
      return false;
    } finally {
      loading = false;
      _notify();
    }
  }

  void acceptDisclosure(bool allowRecording) {
    if (stage != AppStage.disclosure || !authStore.isLoggedIn || loading)
      return;
    _metadataConsent = true;
    _allowRecording = allowRecording && AureumBrand.enterpriseRecorderEnabled;
    errorMessage = null;
    stage = AppStage.enrollment;
    _notify();
  }

  void showDisclosure() {
    if (loading || stage != AppStage.enrollment) return;
    _metadataConsent = false;
    _allowRecording = false;
    stage = AppStage.disclosure;
    errorMessage = null;
    _notify();
  }

  Future<bool> enrollDevice(String rawCode) async {
    if (loading ||
        stage != AppStage.enrollment ||
        !_metadataConsent ||
        !authStore.isLoggedIn)
      return false;
    final code = rawCode.trim().toUpperCase();
    if (!enrollmentCodePattern.hasMatch(code)) {
      errorMessage =
          'Enter the enrollment code provided by your administrator.';
      _notify();
      return false;
    }
    final tenant = authStore.tenantId!;
    final user = authStore.userId!;
    final slug = authStore.tenantSlug!;
    loading = true;
    errorMessage = null;
    _notify();
    try {
      if (!await bridge.pauseEnrollment()) {
        errorMessage = 'Previous device pairing could not be cleared. No code was redeemed.';
        return false;
      }
      if (!_sameSession(tenant, user)) return false;
      final callPermission = await bridge.requestCallPermissions();
      if (!_sameSession(tenant, user)) return false;
      if (!callPermission) {
        errorMessage = 'Call-log permission is required for business call metadata. No device was paired.';
        return false;
      }
      final recordingRequested =
          _allowRecording && await bridge.requestRecordingPermissions();
      if (!_sameSession(tenant, user)) return false;
      final refreshed = await api.refreshSession();
      if (!_sameSession(tenant, user)) return false;
      if (!refreshed || authStore.accessToken == null) {
        errorMessage =
            'Your account session could not be verified. Sign in and retry.';
        return false;
      }
      final result = await bridge.enrollDevice(
        baseUrl: _defaultBaseUrl,
        tenantSlug: slug,
        enrollmentCode: code,
        accessToken: authStore.accessToken!,
        expectedTenantId: tenant,
        userId: user,
        allowRecording: recordingRequested,
      );
      if (!_sameSession(tenant, user)) {
        await bridge.pauseEnrollment();
        return false;
      }
      if (!result.enrolled || result.deviceId == null) {
        errorMessage =
            result.error ??
            'Pairing failed. Try a new administrator-issued code.';
        return false;
      }
      final confirmed = await bridge.isEnrolled(
        expectedTenantId: tenant,
        userId: user,
      );
      final snapshot = confirmed
          ? await bridge.deviceSnapshot(expectedTenantId: tenant, userId: user)
          : DeviceSnapshot.unavailable();
      if (!_sameSession(tenant, user)) {
        await bridge.pauseEnrollment();
        return false;
      }
      if (!snapshot.enrolled ||
          snapshot.deviceId != result.deviceId ||
          (snapshot.recordingEnabled && !recordingRequested)) {
        await bridge.pauseEnrollment();
        errorMessage = 'Pairing could not be verified. Ask your administrator for a new code.';
        return false;
      }
      device = snapshot;
      stage = AppStage.ready;
      await initialize();
      return stage == AppStage.ready && device.enrolled;
    } catch (_) {
      await bridge.pauseEnrollment();
      if (_sameSession(tenant, user))
        errorMessage = 'Pairing failed. Check your connection and permissions.';
      return false;
    } finally {
      if (_sameSession(tenant, user)) {
        loading = false;
        _notify();
      }
    }
  }

  void showSignup() {
    if (!loading) {
      stage = AppStage.signup;
      errorMessage = null;
      _notify();
    }
  }

  void showLogin() {
    if (!loading) {
      stage = AppStage.login;
      errorMessage = null;
      _notify();
    }
  }

  Future<void> signOut() async {
    if (_endingSession || loading) return;
    _endingSession = true;
    loading = true;
    _notify();
    if (!await bridge.pauseEnrollment()) {
      _endingSession = false;
      loading = false;
      errorMessage = 'Device pause could not be confirmed. Retry or revoke this device from the dashboard.';
      _notify();
      return;
    }
    _resetDevice();
    stage = AppStage.loading;
    _notify();
    await api.logout();
    errorMessage = null;
    stage = AppStage.login;
    _endingSession = false;
    loading = false;
    _notify();
  }

  Future<bool> triggerSync() async {
    if (stage != AppStage.ready ||
        !authStore.isLoggedIn ||
        !device.enrolled ||
        _endingSession)
      return false;
    final tenant = authStore.tenantId!;
    final user = authStore.userId!;
    return await bridge.triggerSync(expectedTenantId: tenant, userId: user) &&
        _sameSession(tenant, user);
  }

  Future<void> refresh() => initialize();

  @override
  void dispose() {
    _disposed = true;
    authStore.removeListener(_onSessionChanged);
    super.dispose();
  }
}

class AureumCallApp extends StatefulWidget {
  const AureumCallApp({super.key});

  @override
  State<AureumCallApp> createState() => _AureumCallAppState();
}

class _AureumCallAppState extends State<AureumCallApp> {
  late final AppController controller;

  @override
  void initState() {
    super.initState();
    controller = AppController();
    controller.boot();
  }

  @override
  void dispose() {
    controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: controller,
      builder: (context, _) => MaterialApp(
        key: ValueKey(controller.stage == AppStage.ready),
        title: AureumBrand.appName,
        debugShowCheckedModeBanner: false,
        theme: AureumBrand.theme(),
        home: switch (controller.stage) {
          AppStage.loading => const Scaffold(
            body: Center(child: CircularProgressIndicator()),
          ),
          AppStage.login => LoginScreen(
            onSignedIn: (email, password) => controller.signIn(email, password),
            onSignUp: controller.showSignup,
            loading: controller.loading,
            errorMessage: controller.errorMessage,
          ),
          AppStage.signup => SignupScreen(
            onSignUp: (email, password, displayName, companyName, slug) =>
                controller.signUp(
                  email,
                  password,
                  displayName,
                  companyName,
                  slug,
                ),
            onBack: controller.showLogin,
            loading: controller.loading,
            errorMessage: controller.errorMessage,
          ),
          AppStage.disclosure => DisclosureScreen(
            workspace: controller.workspace,
            onAccepted: controller.acceptDisclosure,
            loading: controller.loading,
            errorMessage: controller.errorMessage,
            onBack: controller.signOut,
          ),
          AppStage.enrollment => EnrollmentScreen(
            workspace: controller.workspace,
            onEnroll: controller.enrollDevice,
            onBack: controller.showDisclosure,
            loading: controller.loading,
            errorMessage: controller.errorMessage,
          ),
          AppStage.ready => MainShell(controller: controller),
        },
      ),
    );
  }
}
