import 'package:flutter/foundation.dart' show kIsWeb, kDebugMode;

/// Base URL for the Harvesta privileged-write Node.js API.
///
/// Android emulator reaches the host loopback via 10.0.2.2.
/// For a physical device, pass the computer's LAN URL with API_BASE_URL.
class ApiConfig {
  static String get baseUrl {
    const configured = String.fromEnvironment('API_BASE_URL');
    if (configured.isNotEmpty) return configured;
    if (kIsWeb) return 'http://localhost:8080';
    if (kDebugMode) return 'http://10.0.2.2:8080';
    return 'http://localhost:8080';
  }
}
