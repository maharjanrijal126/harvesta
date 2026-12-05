import 'dart:convert';
import 'dart:async';
import 'dart:io';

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

  static const Duration _requestTimeout = Duration(seconds: 65);

  final http.Client _client = http.Client();

  /// Best-effort unauthenticated health ping to wake the hosted server early.
  Future<void> warmUp() async {
    try {
      await _client
          .get(Uri.parse('${ApiConfig.baseUrl}/health'))
          .timeout(_requestTimeout);
    } catch (_) {
      // Best-effort only; never surface startup warm-up errors.
    }
  }

  Future<String> _idToken() async {
    final user = FirebaseAuth.instance.currentUser;
    if (user == null) throw StateError('No signed-in user');
    final token = await user.getIdToken();
    if (token == null) throw StateError('Could not obtain ID token');
    return token;
  }

  Future<http.Response> post(String path, {Map<String, dynamic>? body}) async {
    final token = await _idToken();
    try {
      return await _client
          .post(
            Uri.parse('${ApiConfig.baseUrl}$path'),
            headers: {
              'Content-Type': 'application/json',
              'Authorization': 'Bearer $token',
            },
            body: body == null ? null : jsonEncode(body),
          )
          .timeout(_requestTimeout);
    } on TimeoutException {
      throw ApiRequestException(
        'The API at ${ApiConfig.baseUrl} did not respond within ${_requestTimeout.inSeconds} seconds. '
        'Check that the server is running and this device can reach that address. '
        'The request may have completed on the server; refresh the order list before retrying.',
      );
    } on SocketException catch (error) {
      throw ApiRequestException(
        'Could not connect to ${ApiConfig.baseUrl}: ${error.message}. '
        'For a physical phone, configure API_BASE_URL to your computer’s LAN address.',
      );
    } on http.ClientException catch (error) {
      throw ApiRequestException(
        'Could not reach ${ApiConfig.baseUrl}: ${error.message}. '
        'Check the API server and Android device network configuration.',
      );
    }
  }

  Future<http.Response> get(String path) async {
    final token = await _idToken();
    try {
      return await _client
          .get(
            Uri.parse('${ApiConfig.baseUrl}$path'),
            headers: {'Authorization': 'Bearer $token'},
          )
          .timeout(_requestTimeout);
    } on TimeoutException {
      throw ApiRequestException(
        'The API at ${ApiConfig.baseUrl} did not respond within ${_requestTimeout.inSeconds} seconds. '
        'Check that the server is running and this device can reach that address.',
      );
    } on SocketException catch (error) {
      throw ApiRequestException(
        'Could not connect to ${ApiConfig.baseUrl}: ${error.message}. '
        'For a physical phone, configure API_BASE_URL to your computer’s LAN address.',
      );
    } on http.ClientException catch (error) {
      throw ApiRequestException(
        'Could not reach ${ApiConfig.baseUrl}: ${error.message}. '
        'Check the API server and Android device network configuration.',
      );
    }
  }

  /// Parses a JSON response, throwing [ApiException] on non-2xx.
  static Map<String, dynamic> _parse(http.Response res) {
    if (res.statusCode >= 200 && res.statusCode < 300) {
      return jsonDecode(res.body) as Map<String, dynamic>;
    }
    throw ApiException(res.statusCode, res.body);
  }

  Future<Map<String, dynamic>> postJson(
    String path, {
    Map<String, dynamic>? body,
  }) async {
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

  Future<Map<String, dynamic>> getJson(String path) async {
    var response = await get(path);
    if (response.statusCode == 401) {
      final user = FirebaseAuth.instance.currentUser;
      if (user != null) {
        await user.getIdToken(true);
        response = await get(path);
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

class ApiRequestException implements Exception {
  const ApiRequestException(this.message);
  final String message;

  @override
  String toString() => message;
}
