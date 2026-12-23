import 'dart:convert';

import 'package:http/http.dart' as http;

import 'auth_store.dart';

class ApiClient {
  ApiClient({required this.baseUrl, required this.authStore});

  final String baseUrl;
  final AuthStore authStore;

  // ── Auth ──

  Future<Map<String, dynamic>> login(String email, String password, {String? tenantSlug}) async {
    final body = <String, dynamic>{'email': email, 'password': password};
    if (tenantSlug != null) body['tenantSlug'] = tenantSlug;
    final response = await _post('/v1/auth/login', body, auth: false);
    await authStore.saveTokens(
      accessToken: response['accessToken'] as String,
      refreshToken: response['refreshToken'] as String,
      userId: response['user']['id'] as String,
      email: response['user']['email'] as String,
      displayName: response['user']['displayName'] as String,
      tenantId: response['membership']['tenantId'] as String,
      role: response['membership']['role'] as String,
    );
    return response;
  }

  Future<Map<String, dynamic>> signup({
    required String email,
    required String password,
    required String displayName,
    required String companyName,
    required String slug,
  }) async {
    final response = await _post('/v1/auth/signup', {
      'email': email,
      'password': password,
      'displayName': displayName,
      'companyName': companyName,
      'slug': slug,
    }, auth: false);
    await authStore.saveTokens(
      accessToken: response['accessToken'] as String,
      refreshToken: response['refreshToken'] as String,
      userId: response['user']['id'] as String,
      email: response['user']['email'] as String,
      displayName: response['user']['displayName'] as String,
      tenantId: response['membership']['tenantId'] as String,
      role: response['membership']['role'] as String,
    );
    return response;
  }

  Future<void> logout() async {
    final refreshToken = authStore.refreshToken;
    if (refreshToken != null) {
      try { await _post('/v1/auth/logout', {'refreshToken': refreshToken}); } catch (_) {}
    }
    await authStore.clear();
  }

  // ── Dashboard & analytics ──

  Future<Map<String, dynamic>> getDashboard({String? from, String? to}) async {
    final today = DateTime.now().toIso8601String().substring(0, 10);
    return _get('/v1/reports/dashboard?from=${from ?? today}&to=${to ?? today}');
  }

  Future<Map<String, dynamic>> getAnalytics({required String from, required String to, String? teamId}) async {
    final params = 'from=$from&to=$to${teamId != null ? '&teamId=$teamId' : ''}';
    return _get('/v1/reports/analytics?$params');
  }

  // ── Calls ──

  Future<Map<String, dynamic>> getCalls({int limit = 50, int offset = 0, String? direction, String? result, String? employeeId}) async {
    final p = <String, String>{'limit': '$limit', 'offset': '$offset'};
    if (direction != null) p['direction'] = direction;
    if (result != null) p['result'] = result;
    if (employeeId != null) p['employeeId'] = employeeId;
    return _get('/v1/calls?${p.entries.map((e) => '${e.key}=${e.value}').join('&')}');
  }

  Future<Map<String, dynamic>> getCallDetail(String callId) => _get('/v1/calls/$callId');

  // ── Recordings ──

  Future<Map<String, dynamic>> getRecordingInfo(String callEventId) =>
      _get('/v1/recordings/call/$callEventId');

  String getRecordingStreamUrl(String recordingId) => '$baseUrl/v1/recordings/$recordingId/stream';

  Future<Map<String, dynamic>> setDisposition(String callId, {required String disposition, String? note, String? followUpAt}) async {
    final body = <String, dynamic>{'disposition': disposition};
    if (note != null) body['note'] = note;
    if (followUpAt != null) body['followUpAt'] = followUpAt;
    return _post('/v1/calls/$callId/disposition', body);
  }

  Future<List<dynamic>> getFollowUps({String? from, String? to}) async {
    final p = <String>[];
    if (from != null) p.add('from=$from');
    if (to != null) p.add('to=$to');
    final query = p.isNotEmpty ? '?${p.join('&')}' : '';
    final r = await _getRaw('/v1/calls/follow-ups$query');
    return jsonDecode(r.body) as List<dynamic>;
  }

  // ── Teams ──

  Future<List<dynamic>> getTeams() async {
    final r = await _getRaw('/v1/teams');
    return jsonDecode(r.body) as List<dynamic>;
  }

  Future<Map<String, dynamic>> createTeam({required String name, String? managerId}) async {
    final body = <String, dynamic>{'name': name};
    if (managerId != null) body['managerId'] = managerId;
    return _post('/v1/teams', body);
  }

  Future<Map<String, dynamic>> updateTeam(String teamId, {String? name, String? managerId}) async {
    final body = <String, dynamic>{};
    if (name != null) body['name'] = name;
    if (managerId != null) body['managerId'] = managerId;
    return _put('/v1/teams/$teamId', body);
  }

  Future<void> deleteTeam(String teamId) => _delete('/v1/teams/$teamId');

  Future<void> addTeamMember(String teamId, String userId) => _post('/v1/teams/$teamId/members', {'userId': userId}).then((_) {});

  Future<void> removeTeamMember(String teamId, String userId) => _delete('/v1/teams/$teamId/members/$userId');

  // ── Employees ──

  Future<List<dynamic>> getEmployees({String? teamId}) async {
    final query = teamId != null ? '?teamId=$teamId' : '';
    final r = await _getRaw('/v1/employees$query');
    return jsonDecode(r.body) as List<dynamic>;
  }

  Future<Map<String, dynamic>> getEmployeeDetail(String empId) => _get('/v1/employees/$empId');

  Future<Map<String, dynamic>> getEmployeeMetrics(String empId, {String? date}) {
    final query = date != null ? '?date=$date' : '';
    return _get('/v1/employees/$empId/metrics$query');
  }

  // ── Devices ──

  Future<List<dynamic>> getDevices() async {
    final r = await _getRaw('/v1/devices');
    return jsonDecode(r.body) as List<dynamic>;
  }

  Future<Map<String, dynamic>> generateEnrollmentCode() => _post('/v1/devices/enrollment-code', {});

  Future<Map<String, dynamic>> enrollDevice({required String code, required Map<String, dynamic> deviceInfo}) {
    return _post('/v1/devices/enroll', {'code': code, 'deviceInfo': deviceInfo}, auth: false);
  }

  Future<void> revokeDevice(String deviceId) => _delete('/v1/devices/$deviceId');

  Future<void> deviceHeartbeat(String deviceId, Map<String, dynamic> health) {
    return _post('/v1/devices/$deviceId/heartbeat', health).then((_) {});
  }

  // ── Tenant settings ──

  Future<Map<String, dynamic>> getTenantSettings() => _get('/v1/tenants/settings');

  Future<Map<String, dynamic>> updateTenantSettings(Map<String, dynamic> settings) => _put('/v1/tenants/settings', settings);

  // ── Webhooks ──

  Future<List<dynamic>> getWebhooks() async {
    final r = await _getRaw('/v1/webhooks');
    return jsonDecode(r.body) as List<dynamic>;
  }

  Future<Map<String, dynamic>> createWebhook({required String url, required List<String> events, String? secret}) {
    final body = <String, dynamic>{'url': url, 'events': events};
    if (secret != null) body['secret'] = secret;
    return _post('/v1/webhooks', body);
  }

  Future<void> deleteWebhook(String webhookId) => _delete('/v1/webhooks/$webhookId');

  // ── API keys ──

  Future<List<dynamic>> getApiKeys() async {
    final r = await _getRaw('/v1/api-keys');
    return jsonDecode(r.body) as List<dynamic>;
  }

  Future<Map<String, dynamic>> createApiKey({required String name, required List<String> scopes}) {
    return _post('/v1/api-keys', {'name': name, 'scopes': scopes});
  }

  Future<void> revokeApiKey(String keyId) => _delete('/v1/api-keys/$keyId');

  // ── Contacts ──

  Future<List<dynamic>> getContacts({String? search}) async {
    final query = search != null && search.isNotEmpty ? '?search=${Uri.encodeComponent(search)}' : '';
    final r = await _getRaw('/v1/contacts$query');
    return jsonDecode(r.body) as List<dynamic>;
  }

  Future<Map<String, dynamic>> createContact({required String displayName, required String phoneE164, String? company}) {
    final body = <String, dynamic>{'displayName': displayName, 'phoneE164': phoneE164};
    if (company != null) body['company'] = company;
    return _post('/v1/contacts', body);
  }

  Future<void> deleteContact(String contactId) => _delete('/v1/contacts/$contactId');

  // ── Search ──

  Future<Map<String, dynamic>> globalSearch(String query) => _get('/v1/search?q=${Uri.encodeComponent(query)}');

  // ── Analytics summary ──

  Future<Map<String, dynamic>> getAnalyticsSummary({String range = '7d'}) =>
      _get('/v1/analytics/summary?range=$range');

  // ── Billing ──

  Future<List<dynamic>> getPlans() async {
    final r = await _getRaw('/v1/billing/plans');
    return jsonDecode(r.body) as List<dynamic>;
  }

  Future<Map<String, dynamic>> getSubscription() => _get('/v1/billing/subscription');

  Future<Map<String, dynamic>> subscribe(String planName, {String billingCycle = 'monthly'}) =>
      _post('/v1/billing/subscribe', {'plan': planName, 'billingCycle': billingCycle});

  // ── Push notifications ──

  Future<void> registerPushToken({required String deviceId, required String fcmToken}) =>
      _post('/v1/notifications/register', {'deviceId': deviceId, 'fcmToken': fcmToken}).then((_) {});

  // ── Audit log ──

  Future<Map<String, dynamic>> getAuditLog({int limit = 50, int offset = 0}) {
    return _get('/v1/audit?limit=$limit&offset=$offset');
  }

  // ── HTTP layer ──

  Future<Map<String, dynamic>> _get(String path) async {
    final r = await _getRaw(path);
    return jsonDecode(r.body) as Map<String, dynamic>;
  }

  Future<http.Response> _getRaw(String path) async {
    final token = authStore.accessToken;
    final r = await http.get(Uri.parse('$baseUrl$path'), headers: _headers(token));
    if (r.statusCode == 401) {
      if (await _tryRefresh()) {
        return http.get(Uri.parse('$baseUrl$path'), headers: _headers(authStore.accessToken));
      }
    }
    _check(r);
    return r;
  }

  Future<Map<String, dynamic>> _post(String path, Map<String, dynamic> body, {bool auth = true}) async {
    final headers = auth ? _headers(authStore.accessToken) : _headers(null);
    final r = await http.post(Uri.parse('$baseUrl$path'), headers: headers, body: jsonEncode(body));
    if (auth && r.statusCode == 401) {
      if (await _tryRefresh()) return _post(path, body);
    }
    _check(r);
    return r.body.isNotEmpty ? jsonDecode(r.body) as Map<String, dynamic> : {};
  }

  Future<Map<String, dynamic>> _put(String path, Map<String, dynamic> body) async {
    final r = await http.put(Uri.parse('$baseUrl$path'), headers: _headers(authStore.accessToken), body: jsonEncode(body));
    if (r.statusCode == 401) {
      if (await _tryRefresh()) return _put(path, body);
    }
    _check(r);
    return r.body.isNotEmpty ? jsonDecode(r.body) as Map<String, dynamic> : {};
  }

  Future<void> _delete(String path) async {
    final r = await http.delete(Uri.parse('$baseUrl$path'), headers: _headers(authStore.accessToken));
    if (r.statusCode == 401) {
      if (await _tryRefresh()) return _delete(path);
    }
    _check(r);
  }

  Map<String, String> _headers(String? token) {
    final h = <String, String>{'Content-Type': 'application/json'};
    if (token != null) h['Authorization'] = 'Bearer $token';
    return h;
  }

  Future<bool> _tryRefresh() async {
    final rt = authStore.refreshToken;
    if (rt == null) return false;
    try {
      final r = await http.post(
        Uri.parse('$baseUrl/v1/auth/refresh'),
        headers: {'Content-Type': 'application/json'},
        body: jsonEncode({'refreshToken': rt}),
      );
      if (r.statusCode == 200) {
        final data = jsonDecode(r.body) as Map<String, dynamic>;
        await authStore.updateTokens(accessToken: data['accessToken'] as String, refreshToken: data['refreshToken'] as String);
        return true;
      }
    } catch (_) {}
    await authStore.clear();
    return false;
  }

  void _check(http.Response r) {
    if (r.statusCode >= 400) {
      final body = r.body.isNotEmpty ? jsonDecode(r.body) : {};
      throw ApiException(
        statusCode: r.statusCode,
        code: body['code'] as String? ?? 'UNKNOWN',
        message: body['message'] as String? ?? 'Request failed',
      );
    }
  }
}

class ApiException implements Exception {
  const ApiException({required this.statusCode, required this.code, required this.message});
  final int statusCode;
  final String code;
  final String message;
  @override
  String toString() => 'ApiException($statusCode, $code): $message';
}
