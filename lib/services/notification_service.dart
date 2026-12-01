import 'dart:async';

import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/material.dart';

import '../core/app_nav.dart';
import '../screens/notifications_page.dart';
import 'api_client.dart';
import 'session.dart';

/// Top-level background/terminated message handler. Must be a top-level (or
/// static) function annotated as an entry point so the FCM plugin can find it.
@pragma('vm:entry-point')
Future<void> _backgroundHandler(RemoteMessage message) async {
  // Data is already persisted server-side; nothing else is required here.
}

/// Wires up Firebase Cloud Messaging: permission, foreground display, and
/// navigation when a notification is tapped (background or cold start).
class NotificationService {
  NotificationService._();
  static final NotificationService instance = NotificationService._();

  final _messaging = FirebaseMessaging.instance;
  bool _initialized = false;

  Future<void> init() async {
    if (_initialized) return;
    _initialized = true;

    FirebaseMessaging.onBackgroundMessage(_backgroundHandler);

    await _messaging.requestPermission(alert: true, badge: true, sound: true);

    // Re-register the token whenever it rotates so the server stays current.
    _messaging.onRegistered.listen((token) {
      unawaited(_registerToken(token));
    });

    // Foreground messages: surface a lightweight in-app banner.
    FirebaseMessaging.onMessage.listen(_onForegroundMessage);

    // Tapped from background state.
    FirebaseMessaging.onMessageOpenedApp.listen(_openNotifications);

    // Cold start: app launched from a notification tap.
    final initial = await _messaging.getInitialMessage();
    if (initial != null) _openNotifications(initial);
  }

  void _onForegroundMessage(RemoteMessage message) {
    final ctx = navigatorKey.currentContext;
    if (ctx == null) return;
    final title = message.notification?.title ?? 'Harvesta';
    final body = message.notification?.body ?? '';
    ScaffoldMessenger.of(ctx)
      ..hideCurrentSnackBar()
      ..showSnackBar(
        SnackBar(
          content: Text('$title\n$body'.trim()),
          behavior: SnackBarBehavior.floating,
        ),
      );
  }

  void _openNotifications(RemoteMessage message) {
    final uid = Session.user?.uid;
    if (uid == null) return;
    navigatorKey.currentState?.push(
      MaterialPageRoute(builder: (_) => NotificationsPage(uid: uid)),
    );
  }

  Future<void> _registerToken(String token) async {
    try {
      await ApiClient.instance.postJson('/devices/register', body: {'token': token});
    } catch (_) {
      // Best-effort; the server also re-registers on next login.
    }
  }
}