import 'package:flutter/foundation.dart' show kIsWeb, kDebugMode;

/// Base URL for the Harvesta privileged-write Node.js API.
///
/// Android emulator reaches the host loopback via 10.0.2.2.
/// In release, point this at the Cloud Run service URL.
class ApiConfig {
  static String get baseUrl {
    if (kIsWeb) return 'http://localhost:8080';
    if (kDebugMode) return 'http://10.0.2.2:8080';
    return String.fromEnvironment('API_BASE_URL', defaultValue: 'http://localhost:8080');
  }
}
