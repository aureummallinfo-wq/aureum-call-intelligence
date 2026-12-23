import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';

class AuthStore extends ChangeNotifier {
  String? _accessToken;
  String? _refreshToken;
  String? _userId;
  String? _email;
  String? _displayName;
  String? _tenantId;
  String? _role;

  String? get accessToken => _accessToken;
  String? get refreshToken => _refreshToken;
  String? get userId => _userId;
  String? get email => _email;
  String? get displayName => _displayName;
  String? get tenantId => _tenantId;
  String? get role => _role;
  bool get isLoggedIn => _accessToken != null;

  Future<void> load() async {
    final prefs = await SharedPreferences.getInstance();
    _accessToken = prefs.getString('access_token');
    _refreshToken = prefs.getString('refresh_token');
    _userId = prefs.getString('user_id');
    _email = prefs.getString('user_email');
    _displayName = prefs.getString('display_name');
    _tenantId = prefs.getString('tenant_id');
    _role = prefs.getString('role');
    notifyListeners();
  }

  Future<void> saveTokens({
    required String accessToken,
    required String refreshToken,
    required String userId,
    required String email,
    required String displayName,
    required String tenantId,
    required String role,
  }) async {
    _accessToken = accessToken;
    _refreshToken = refreshToken;
    _userId = userId;
    _email = email;
    _displayName = displayName;
    _tenantId = tenantId;
    _role = role;

    final prefs = await SharedPreferences.getInstance();
    await prefs.setString('access_token', accessToken);
    await prefs.setString('refresh_token', refreshToken);
    await prefs.setString('user_id', userId);
    await prefs.setString('user_email', email);
    await prefs.setString('display_name', displayName);
    await prefs.setString('tenant_id', tenantId);
    await prefs.setString('role', role);
    notifyListeners();
  }

  Future<void> updateTokens({required String accessToken, required String refreshToken}) async {
    _accessToken = accessToken;
    _refreshToken = refreshToken;
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString('access_token', accessToken);
    await prefs.setString('refresh_token', refreshToken);
    notifyListeners();
  }

  Future<void> clear() async {
    _accessToken = null;
    _refreshToken = null;
    _userId = null;
    _email = null;
    _displayName = null;
    _tenantId = null;
    _role = null;
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove('access_token');
    await prefs.remove('refresh_token');
    await prefs.remove('user_id');
    await prefs.remove('user_email');
    await prefs.remove('display_name');
    await prefs.remove('tenant_id');
    await prefs.remove('role');
    notifyListeners();
  }
}
