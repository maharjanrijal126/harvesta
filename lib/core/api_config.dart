/// Base URL for the Harvesta privileged-write Node.js API.
///
/// Defaults to the hosted Render backend so debug and release builds work
/// out of the box. Override at run/build time with API_BASE_URL (for example
/// http://10.0.2.2:8080 for an Android emulator targeting a local server).
class ApiConfig {
  static const String defaultUrl = 'https://harvesta-vkol.onrender.com';

  static String get baseUrl {
    const configured = String.fromEnvironment('API_BASE_URL');
    if (configured.isNotEmpty) return configured;
    const lanUrl = String.fromEnvironment('API_LAN_URL');
    if (lanUrl.isNotEmpty) return lanUrl;
    return defaultUrl;
  }
}
