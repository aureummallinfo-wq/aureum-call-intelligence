import 'package:flutter/foundation.dart';
import 'package:material_ui/material_ui.dart';

import 'brand/brand_config.dart';
import 'data/api_client.dart';
import 'data/auth_store.dart';
import 'models/call_record.dart';
import 'platform/native_bridge.dart';
import 'screens/main_shell.dart';
import 'screens/onboarding.dart' show LoginScreen, SignupScreen, DisclosureScreen, EnrollmentScreen;

enum AppStage { loading, login, signup, disclosure, enrollment, ready }

class AppController extends ChangeNotifier {
  AppController({this.bridge = const NativeBridge()});

  final NativeBridge bridge;
  final AuthStore authStore = AuthStore();
  late final ApiClient api;

  AppStage stage = AppStage.loading;
  bool loading = false;
  String employeeName = 'Sales Agent';
  String workspace = 'Aureum Sales CRM';
  DeviceSnapshot device = kDebugMode
      ? DeviceSnapshot.demo()
      : DeviceSnapshot.unavailable();
  List<CallRecord> calls = kDebugMode ? demoCalls() : const [];

  Map<String, dynamic>? dashboardData;
  String? errorMessage;

  static const _defaultBaseUrl = String.fromEnvironment(
    'API_BASE_URL',
    defaultValue: 'http://10.0.2.2:3000',
  );

  Future<void> boot() async {
    api = ApiClient(baseUrl: _defaultBaseUrl, authStore: authStore);
    await authStore.load();
    if (authStore.isLoggedIn) {
      employeeName = authStore.displayName ?? 'Sales Agent';
      stage = AppStage.ready;
      notifyListeners();
      await initialize();
    } else {
      stage = AppStage.login;
      notifyListeners();
    }
  }

  Future<void> initialize() async {
    loading = true;
    notifyListeners();
    try {
      final results = await Future.wait<Object>([
        bridge.deviceSnapshot(),
        bridge.recentCalls(),
        _loadDashboard(),
      ]);
      device = results[0] as DeviceSnapshot;
      calls = results[1] as List<CallRecord>;
      errorMessage = null;
    } catch (e) {
      errorMessage = e.toString();
    }
    loading = false;
    notifyListeners();
  }

  Future<Object> _loadDashboard() async {
    try {
      dashboardData = await api.getDashboard();
    } catch (_) {
      dashboardData = null;
    }
    return dashboardData ?? {};
  }

  Future<bool> signUp(String email, String password, String displayName, String companyName, String slug) async {
    loading = true;
    errorMessage = null;
    notifyListeners();
    try {
      await api.signup(
        email: email,
        password: password,
        displayName: displayName,
        companyName: companyName,
        slug: slug,
      );
      employeeName = displayName.isNotEmpty ? displayName : email.split('@').first;
      loading = false;
      stage = AppStage.disclosure;
      notifyListeners();
      return true;
    } on ApiException catch (e) {
      errorMessage = e.message;
      loading = false;
      notifyListeners();
      return false;
    } catch (e) {
      errorMessage = kDebugMode ? e.toString() : 'Signup failed. Check your network.';
      loading = false;
      notifyListeners();
      return false;
    }
  }

  Future<bool> signIn(String email, String password) async {
    loading = true;
    errorMessage = null;
    notifyListeners();
    try {
      await api.login(email, password);
      employeeName = authStore.displayName ?? email
          .split('@')
          .first
          .split(RegExp(r'[._-]'))
          .where((part) => part.isNotEmpty)
          .map((part) => '${part[0].toUpperCase()}${part.substring(1)}')
          .join(' ');
      if (employeeName.isEmpty) employeeName = 'Sales Agent';
      loading = false;
      stage = AppStage.disclosure;
      notifyListeners();
      return true;
    } on ApiException catch (e) {
      errorMessage = e.message;
      loading = false;
      notifyListeners();
      return false;
    } catch (e) {
      errorMessage = kDebugMode ? e.toString() : 'Connection failed. Check your network.';
      loading = false;
      notifyListeners();
      return false;
    }
  }

  void acceptDisclosure() {
    stage = AppStage.enrollment;
    notifyListeners();
  }

  void showSignup() {
    stage = AppStage.signup;
    errorMessage = null;
    notifyListeners();
  }

  void showLogin() {
    stage = AppStage.login;
    errorMessage = null;
    notifyListeners();
  }

  void finishEnrollment() {
    stage = AppStage.ready;
    initialize();
  }

  Future<void> signOut() async {
    await api.logout();
    stage = AppStage.login;
    calls = kDebugMode ? demoCalls() : const [];
    dashboardData = null;
    notifyListeners();
  }

  Future<void> refresh() => initialize();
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
    return MaterialApp(
      title: AureumBrand.appName,
      debugShowCheckedModeBanner: false,
      theme: AureumBrand.theme(),
      home: ListenableBuilder(
        listenable: controller,
        builder: (context, _) => switch (controller.stage) {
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
                controller.signUp(email, password, displayName, companyName, slug),
            onBack: controller.showLogin,
            loading: controller.loading,
            errorMessage: controller.errorMessage,
          ),
          AppStage.disclosure => DisclosureScreen(
            onAccepted: controller.acceptDisclosure,
            onBack: controller.signOut,
          ),
          AppStage.enrollment => EnrollmentScreen(
            bridge: controller.bridge,
            onFinished: controller.finishEnrollment,
          ),
          AppStage.ready => MainShell(
            controller: controller,
          ),
        },
      ),
    );
  }
}
