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
    if (kDebugMode) {
      // Physical Android devices reach the development computer over LAN.
      // Android Studio emulator users can still override this at run time:
      // flutter run --dart-define=API_BASE_URL=http://10.0.2.2:8080
      const lanUrl = String.fromEnvironment(
        'API_LAN_URL',
        defaultValue: 'http://192.168.1.6:8080',
      );
      return lanUrl;
    }
    return 'http://localhost:8080';
  }
}
