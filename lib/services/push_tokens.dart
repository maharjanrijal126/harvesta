import 'package:firebase_messaging/firebase_messaging.dart';

import 'api_client.dart';

/// Registers the FCM device token with the backend on login so the server can
/// send targeted push notifications. Delivery channels are wired up once
/// provider credentials are configured.
class PushTokens {
  PushTokens._();
  static final PushTokens instance = PushTokens._();

  final _messaging = FirebaseMessaging.instance;

  Future<void> register() async {
    try {
      final token = await _messaging.getToken();
      if (token == null) return;
      await ApiClient.instance.postJson('/devices/register', body: {'token': token});
    } catch (_) {
      // Token registration is best-effort; never block login on it.
    }
  }
}
