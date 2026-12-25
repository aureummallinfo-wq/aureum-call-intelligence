import 'dart:convert';

import 'package:http/http.dart' as http;

import 'auth_store.dart';

class ApiClient {
  ApiClient({
    required this.baseUrl,
    required this.authStore,
    http.Client? client,
  }) : _client = client ?? http.Client();

  final String baseUrl;
  final AuthStore authStore;
  final http.Client _client;
  static const _requestTimeout = Duration(seconds: 20);
  Future<bool>? _refreshInFlight;

  // ── Auth ──

  Future<Map<String, dynamic>> login(
    String email,
    String password, {
    String? tenantSlug,
  }) async {
    final body = <String, dynamic>{'email': email, 'password': password};
    if (tenantSlug != null) body['tenantSlug'] = tenantSlug;
    final response = await _post('/v1/auth/login', body, auth: false);
    await _saveSession(response);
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
    await _saveSession(response);
    return response;
  }

  Future<void> _saveSession(Map<String, dynamic> data) async {
    String requireString(dynamic value) {
      if (value is! String || value.isEmpty) {
        throw const ApiException(
          statusCode: 502,
          code: 'INVALID_SESSION',
          message: 'The server returned an incomplete account session.',
        );
      }
      return value;
    }

    final tenant = data['tenant'];
    final membership = data['membership'];
    final user = data['user'];
    if (tenant is! Map ||
        membership is! Map ||
        user is! Map ||
        tenant['id'] != membership['tenantId']) {
      throw const ApiException(
        statusCode: 502,
        code: 'INVALID_SESSION',
        message: 'The server returned an incomplete workspace session.',
      );
    }
    final slug = requireString(tenant['slug']);
    if (!RegExp(r'^[a-z0-9-]+$').hasMatch(slug)) {
      throw const ApiException(
        statusCode: 502,
        code: 'INVALID_SESSION',
        message: 'The workspace identity could not be verified.',
      );
    }
    await authStore.saveTokens(
      accessToken: requireString(data['accessToken']),
      refreshToken: requireString(data['refreshToken']),
      userId: requireString(user['id']),
      email: requireString(user['email']),
      displayName: requireString(user['displayName']),
      tenantId: requireString(membership['tenantId']),
      tenantSlug: slug,
      tenantName: requireString(tenant['name']),
      role: requireString(membership['role']),
    );
  }

  Future<void> logout() async {
    final refreshToken = authStore.refreshToken;
    if (refreshToken != null) {
      try {
        await _post('/v1/auth/logout', {
          'refreshToken': refreshToken,
        }, auth: false);
      } catch (_) {}
    }
    await authStore.clear();
  }

  // Pairing uses a current user access token in addition to the one-time code.
  // The native side sends it only to the production API and does not store it.
  Future<bool> refreshSession() => _tryRefresh();

  // ── Dashboard & analytics ──

  Future<Map<String, dynamic>> getDashboard({String? from, String? to}) async {
    final today = DateTime.now().toIso8601String().substring(0, 10);
    return _get(
      '/v1/reports/dashboard?from=${from ?? today}&to=${to ?? today}',
    );
  }

  Future<Map<String, dynamic>> getAnalytics({
    required String from,
    required String to,
    String? teamId,
  }) async {
    final params =
        'from=$from&to=$to${teamId != null ? '&teamId=$teamId' : ''}';
    return _get('/v1/reports/analytics?$params');
  }

  // ── Calls ──

  Future<Map<String, dynamic>> getCalls({
    int limit = 50,
    int offset = 0,
    String? direction,
    String? result,
    String? employeeId,
  }) async {
    final p = <String, String>{'limit': '$limit', 'offset': '$offset'};
    if (direction != null) p['direction'] = direction;
    if (result != null) p['result'] = result;
    if (employeeId != null) p['employeeId'] = employeeId;
    return _get(
      '/v1/calls?${p.entries.map((e) => '${e.key}=${e.value}').join('&')}',
    );
  }

  Future<Map<String, dynamic>> getCallDetail(String callId) =>
      _get('/v1/calls/$callId');

  Future<Map<String, dynamic>> resolveCall(String clientEventId) =>
      _get('/v1/calls/client-event/${Uri.encodeComponent(clientEventId)}');

  // Only use these headers with the API's own recording stream endpoint.
  Map<String, String> get recordingHeaders => _headers(authStore.accessToken);

  // ── Recordings ──

  Future<Map<String, dynamic>> getRecordingInfo(String callEventId) =>
      _get('/v1/recordings/call/$callEventId');

  String getRecordingStreamUrl(String recordingId) =>
      '$baseUrl/v1/recordings/$recordingId/stream';

  Future<Map<String, dynamic>> setDisposition(
    String callId, {
    required String disposition,
    String? note,
    String? followUpAt,
  }) async {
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

  Future<Map<String, dynamic>> createTeam({
    required String name,
    String? managerId,
  }) async {
    final body = <String, dynamic>{'name': name};
    if (managerId != null) body['managerId'] = managerId;
    return _post('/v1/teams', body);
  }

  Future<Map<String, dynamic>> updateTeam(
    String teamId, {
    String? name,
    String? managerId,
  }) async {
    final body = <String, dynamic>{};
    if (name != null) body['name'] = name;
    if (managerId != null) body['managerId'] = managerId;
    return _put('/v1/teams/$teamId', body);
  }

  Future<void> deleteTeam(String teamId) => _delete('/v1/teams/$teamId');

  Future<void> addTeamMember(String teamId, String userId) =>
      _post('/v1/teams/$teamId/members', {'userId': userId}).then((_) {});

  Future<void> removeTeamMember(String teamId, String userId) =>
      _delete('/v1/teams/$teamId/members/$userId');

  // ── Employees ──

  Future<List<dynamic>> getEmployees({String? teamId}) async {
    final query = teamId != null ? '?teamId=$teamId' : '';
    final r = await _getRaw('/v1/employees$query');
    return jsonDecode(r.body) as List<dynamic>;
  }

  Future<Map<String, dynamic>> getEmployeeDetail(String empId) =>
      _get('/v1/employees/$empId');

  Future<Map<String, dynamic>> getEmployeeMetrics(
    String empId, {
    String? date,
  }) {
    final query = date != null ? '?date=$date' : '';
    return _get('/v1/employees/$empId/metrics$query');
  }

  // ── Devices ──

  Future<List<dynamic>> getDevices() async {
    final r = await _getRaw('/v1/devices');
    final body = jsonDecode(r.body);
    return body is Map && body['data'] is List
        ? body['data'] as List<dynamic>
        : const [];
  }

  Future<Map<String, dynamic>> generateEnrollmentCode({
    required String employeeId,
  }) => _post('/v1/devices/enrollment-code', {'employeeId': employeeId});

  // The native bridge completes enrollment. Device credentials never enter
  // Flutter or the user's authenticated REST session.

  Future<void> revokeDevice(String deviceId) =>
      _delete('/v1/devices/$deviceId');

  Future<void> deviceHeartbeat(String deviceId, Map<String, dynamic> health) {
    return _post('/v1/devices/$deviceId/heartbeat', health).then((_) {});
  }

  // ── Tenant settings ──

  Future<Map<String, dynamic>> getTenantSettings() =>
      _get('/v1/tenants/settings');

  Future<Map<String, dynamic>> updateTenantSettings(
    Map<String, dynamic> settings,
  ) => _put('/v1/tenants/settings', settings);

  // ── Webhooks ──

  Future<List<dynamic>> getWebhooks() async {
    final r = await _getRaw('/v1/webhooks');
    return jsonDecode(r.body) as List<dynamic>;
  }

  Future<Map<String, dynamic>> createWebhook({
    required String url,
    required List<String> events,
    String? secret,
  }) {
    final body = <String, dynamic>{'url': url, 'events': events};
    if (secret != null) body['secret'] = secret;
    return _post('/v1/webhooks', body);
  }

  Future<void> deleteWebhook(String webhookId) =>
      _delete('/v1/webhooks/$webhookId');

  // ── API keys ──

  Future<List<dynamic>> getApiKeys() async {
    final r = await _getRaw('/v1/api-keys');
    return jsonDecode(r.body) as List<dynamic>;
  }

  Future<Map<String, dynamic>> createApiKey({
    required String name,
    required List<String> scopes,
  }) {
    return _post('/v1/api-keys', {'name': name, 'scopes': scopes});
  }

  Future<void> revokeApiKey(String keyId) => _delete('/v1/api-keys/$keyId');

  // ── Contacts ──

  Future<List<dynamic>> getContacts({String? search}) async {
    final query = search != null && search.isNotEmpty
        ? '?search=${Uri.encodeComponent(search)}'
        : '';
    final r = await _getRaw('/v1/contacts$query');
    return jsonDecode(r.body) as List<dynamic>;
  }

  Future<Map<String, dynamic>> createContact({
    required String displayName,
    required String phoneE164,
    String? company,
  }) {
    final body = <String, dynamic>{
      'displayName': displayName,
      'phoneE164': phoneE164,
    };
    if (company != null) body['company'] = company;
    return _post('/v1/contacts', body);
  }

  Future<void> deleteContact(String contactId) =>
      _delete('/v1/contacts/$contactId');

  // ── Search ──

  Future<Map<String, dynamic>> globalSearch(String query) =>
      _get('/v1/search?q=${Uri.encodeComponent(query)}');

  // ── Analytics summary ──

  Future<Map<String, dynamic>> getAnalyticsSummary({String range = '7d'}) =>
      _get('/v1/analytics/summary?range=$range');

  // ── Billing ──

  Future<List<dynamic>> getPlans() async {
    final r = await _getRaw('/v1/billing/plans');
    return jsonDecode(r.body) as List<dynamic>;
  }

  Future<Map<String, dynamic>> getSubscription() =>
      _get('/v1/billing/subscription');

  Future<Map<String, dynamic>> subscribe(
    String planName, {
    String billingCycle = 'monthly',
  }) => _post('/v1/billing/subscribe', {
    'plan': planName,
    'billingCycle': billingCycle,
  });

  // ── Push notifications ──

  Future<void> registerPushToken({
    required String deviceId,
    required String fcmToken,
  }) => _post('/v1/notifications/register', {
    'deviceId': deviceId,
    'fcmToken': fcmToken,
  }).then((_) {});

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
    return _request((headers) => _send('GET', path, headers));
  }

  Future<Map<String, dynamic>> _post(
    String path,
    Map<String, dynamic> body, {
    bool auth = true,
  }) async {
    final r = await _request(
      (headers) => _send('POST', path, headers, body),
      auth: auth,
    );
    return r.body.isNotEmpty ? jsonDecode(r.body) as Map<String, dynamic> : {};
  }

  Future<Map<String, dynamic>> _put(
    String path,
    Map<String, dynamic> body,
  ) async {
    final r = await _request((headers) => _send('PUT', path, headers, body));
    return r.body.isNotEmpty ? jsonDecode(r.body) as Map<String, dynamic> : {};
  }

  Future<void> _delete(String path) async {
    await _request((headers) => _send('DELETE', path, headers));
  }

  Future<http.Response> _send(
    String method,
    String path,
    Map<String, String> headers, [
    Map<String, dynamic>? body,
  ]) async {
    final request = http.Request(method, Uri.parse('$baseUrl$path'))
      ..followRedirects = false
      ..headers.addAll(headers);
    if (body != null) request.body = jsonEncode(body);
    return http.Response.fromStream(await _client.send(request));
  }

  Future<http.Response> _request(
    Future<http.Response> Function(Map<String, String>) send, {
    bool auth = true,
  }) async {
    final user = authStore.userId;
    final tenant = authStore.tenantId;
    final sentToken = auth ? authStore.accessToken : null;
    var response = await send(_headers(sentToken)).timeout(_requestTimeout);
    if (auth && response.statusCode == 401 && user != null && tenant != null) {
      if (authStore.userId != user || authStore.tenantId != tenant) {
        throw const ApiException(
          statusCode: 401,
          code: 'SESSION_CHANGED',
          message: 'Your account session changed.',
        );
      }
      final refreshed =
          (authStore.accessToken != sentToken && authStore.isLoggedIn) ||
          await _tryRefresh();
      if (refreshed &&
          authStore.userId == user &&
          authStore.tenantId == tenant) {
        response = await send(_headers(authStore.accessToken))
            .timeout(_requestTimeout);
      }
      if (response.statusCode == 401 &&
          authStore.userId == user &&
          authStore.tenantId == tenant) {
        await authStore.clear();
      }
    }
    if (auth && (authStore.userId != user || authStore.tenantId != tenant)) {
      throw const ApiException(
        statusCode: 401,
        code: 'SESSION_CHANGED',
        message: 'Your account session ended. Please sign in again.',
      );
    }
    _check(response);
    return response;
  }

  Map<String, String> _headers(String? token) {
    final h = <String, String>{'Content-Type': 'application/json'};
    if (token != null) {
      h['Authorization'] = 'Bearer $token';
      if (authStore.tenantId != null) h['X-Tenant-Id'] = authStore.tenantId!;
    }
    return h;
  }

  Future<bool> _tryRefresh() {
    final inFlight = _refreshInFlight;
    if (inFlight != null) return inFlight;
    final future = _refreshSession();
    _refreshInFlight = future;
    return future.whenComplete(() {
      if (identical(_refreshInFlight, future)) _refreshInFlight = null;
    });
  }

  Future<bool> _refreshSession() async {
    final rt = authStore.refreshToken;
    if (rt == null) return false;
    final user = authStore.userId;
    final tenant = authStore.tenantId;
    try {
      final r = await _send(
        'POST',
        '/v1/auth/refresh',
        {'Content-Type': 'application/json'},
        {'refreshToken': rt},
      ).timeout(_requestTimeout);
      if (authStore.refreshToken != rt ||
          authStore.userId != user ||
          authStore.tenantId != tenant)
        return false;
      if (r.statusCode == 200) {
        final data = jsonDecode(r.body) as Map<String, dynamic>;
        final access = data['accessToken'];
        final refresh = data['refreshToken'];
        if (access is String &&
            access.isNotEmpty &&
            refresh is String &&
            refresh.isNotEmpty) {
          await authStore.updateTokens(
            accessToken: access,
            refreshToken: refresh,
          );
          return true;
        }
      }
    } catch (_) {}
    if (authStore.refreshToken == rt &&
        authStore.userId == user &&
        authStore.tenantId == tenant) {
      await authStore.clear();
    }
    return false;
  }

  void _check(http.Response r) {
    if (r.statusCode >= 300 && r.statusCode < 400) {
      throw const ApiException(
        statusCode: 502,
        code: 'UNEXPECTED_REDIRECT',
        message: 'The server returned an unexpected redirect.',
      );
    }
    if (r.statusCode >= 400) {
      dynamic body;
      try {
        body = jsonDecode(r.body);
      } catch (_) {
        body = null;
      }
      final code = body is Map && body['code'] is String
          ? body['code'] as String
          : 'UNKNOWN';
      final message = switch (code) {
        'INVALID_CREDENTIALS' => 'Invalid email or password.',
        'PUBLIC_SIGNUP_DISABLED' =>
          'Account creation is disabled. Contact your workspace administrator.',
        _ => switch (r.statusCode) {
          401 => 'Your session could not be verified. Please sign in again.',
          403 => 'You do not have permission for this action.',
          429 => 'Too many requests. Please wait a minute and retry.',
          _ => 'Request failed. Please try again.',
        },
      };
      throw ApiException(
        statusCode: r.statusCode,
        code: code,
        message: message,
      );
    }
  }
}

class ApiException implements Exception {
  const ApiException({
    required this.statusCode,
    required this.code,
    required this.message,
  });
  final int statusCode;
  final String code;
  final String message;
  @override
  String toString() => 'ApiException($statusCode, $code): $message';
}
