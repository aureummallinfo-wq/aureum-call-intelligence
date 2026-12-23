import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// Account session is deliberately memory-only. Device pairing credentials are
/// separately managed by the native encrypted store after explicit consent.
class AuthStore extends ChangeNotifier {
  String? _accessToken;
  String? _refreshToken;
  String? _userId;
  String? _email;
  String? _displayName;
  String? _tenantId;
  String? _tenantSlug;
  String? _tenantName;
  String? _role;

  String? get accessToken => _accessToken;
  String? get refreshToken => _refreshToken;
  String? get userId => _userId;
  String? get email => _email;
  String? get displayName => _displayName;
  String? get tenantId => _tenantId;
  String? get tenantSlug => _tenantSlug;
  String? get tenantName => _tenantName;
  String? get role => _role;
  bool get isLoggedIn => [
    _accessToken,
    _refreshToken,
    _userId,
    _tenantId,
    _tenantSlug,
    _tenantName,
  ].every((value) => value != null && value.isNotEmpty);

  // Remove all old auth/session keys without reading their values.
  Future<void> load() async {
    final prefs = await SharedPreferences.getInstance();
    for (final key in const [
      'access_token',
      'refresh_token',
      'user_id',
      'user_email',
      'display_name',
      'tenant_id',
      'tenant_slug',
      'tenant_name',
      'role',
    ]) {
      await prefs.remove(key);
    }
    notifyListeners();
  }

  Future<void> saveTokens({
    required String accessToken,
    required String refreshToken,
    required String userId,
    required String email,
    required String displayName,
    required String tenantId,
    required String tenantSlug,
    required String tenantName,
    required String role,
  }) async {
    _accessToken = accessToken;
    _refreshToken = refreshToken;
    _userId = userId;
    _email = email;
    _displayName = displayName;
    _tenantId = tenantId;
    _tenantSlug = tenantSlug;
    _tenantName = tenantName;
    _role = role;
    notifyListeners();
  }

  Future<void> updateTokens({
    required String accessToken,
    required String refreshToken,
  }) async {
    _accessToken = accessToken;
    _refreshToken = refreshToken;
    notifyListeners();
  }

  Future<void> clear() async {
    _accessToken = null;
    _refreshToken = null;
    _userId = null;
    _email = null;
    _displayName = null;
    _tenantId = null;
    _tenantSlug = null;
    _tenantName = null;
    _role = null;
    notifyListeners();
  }
}
