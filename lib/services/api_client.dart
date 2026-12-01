import 'dart:convert';

import 'package:firebase_auth/firebase_auth.dart';
import 'package:http/http.dart' as http;

import '../core/api_config.dart';

/// Thin HTTP client for privileged-write calls to the Harvesta Node API.
///
/// Attaches the current Firebase ID token as a bearer token on every request
/// and maps responses to typed results. Existing direct Firestore reads in
/// [lib/services/db.dart] are untouched.
class ApiClient {
  ApiClient._();
  static final ApiClient instance = ApiClient._();

  final http.Client _client = http.Client();

  Future<String> _idToken() async {
    final user = FirebaseAuth.instance.currentUser;
    if (user == null) throw StateError('No signed-in user');
    final token = await user.getIdToken();
    if (token == null) throw StateError('Could not obtain ID token');
    return token;
  }

  Future<http.Response> post(String path, {Map<String, dynamic>? body}) async {
    final token = await _idToken();
    return _client.post(
      Uri.parse('${ApiConfig.baseUrl}$path'),
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer $token',
      },
      body: body == null ? null : jsonEncode(body),
    );
  }

  /// Parses a JSON response, throwing [ApiException] on non-2xx.
  static Map<String, dynamic> _parse(http.Response res) {
    if (res.statusCode >= 200 && res.statusCode < 300) {
      return jsonDecode(res.body) as Map<String, dynamic>;
    }
    throw ApiException(res.statusCode, res.body);
  }

  Future<Map<String, dynamic>> postJson(String path, {Map<String, dynamic>? body}) async {
    var response = await post(path, body: body);
    if (response.statusCode == 401) {
      // Refresh a cached Firebase ID token if the API reports it as expired
      // or invalid, then retry once with the refreshed token.
      final user = FirebaseAuth.instance.currentUser;
      if (user != null) {
        await user.getIdToken(true);
        response = await post(path, body: body);
      }
    }
    return _parse(response);
  }

  void dispose() => _client.close();
}

class ApiException implements Exception {
  final int statusCode;
  final String body;
  ApiException(this.statusCode, this.body);
  @override
  String toString() => 'ApiException $statusCode: $body';
}
