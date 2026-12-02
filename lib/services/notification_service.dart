import 'dart:async';

import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';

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
  final _localNotifications = FlutterLocalNotificationsPlugin();
  static const _androidChannel = AndroidNotificationChannel(
    'harvesta_alerts',
    'Harvesta alerts',
    description: 'Order, verification and account updates',
    importance: Importance.max,
  );
  bool _initialized = false;
  bool _localNotificationsReady = false;

  Future<void> init() async {
    if (_initialized) return;
    _initialized = true;

    FirebaseMessaging.onBackgroundMessage(_backgroundHandler);

    await _messaging.requestPermission(alert: true, badge: true, sound: true);
    if (defaultTargetPlatform == TargetPlatform.android) {
      await _localNotifications.initialize(
        const InitializationSettings(
          android: AndroidInitializationSettings('@mipmap/ic_launcher'),
        ),
        onDidReceiveNotificationResponse: (_) => _openNotifications(),
      );
      await _localNotifications
          .resolvePlatformSpecificImplementation<
            AndroidFlutterLocalNotificationsPlugin
          >()
          ?.createNotificationChannel(_androidChannel);
      await _localNotifications
          .resolvePlatformSpecificImplementation<
            AndroidFlutterLocalNotificationsPlugin
          >()
          ?.requestNotificationsPermission();
      _localNotificationsReady = true;
    }

    // Re-register the token whenever it rotates so the server stays current.
    _messaging.onRegistered.listen((token) {
      unawaited(_registerToken(token));
    });

    // Foreground Android messages are surfaced as system notifications.
    FirebaseMessaging.onMessage.listen(_onForegroundMessage);

    // Tapped from background state.
    FirebaseMessaging.onMessageOpenedApp.listen((_) => _openNotifications());

    // Cold start: app launched from a notification tap.
    final initial = await _messaging.getInitialMessage();
    if (initial != null) _openNotifications();
  }

  void _onForegroundMessage(RemoteMessage message) {
    if (_localNotificationsReady) {
      unawaited(_showForegroundNotification(message));
      return;
    }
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

  Future<void> _showForegroundNotification(RemoteMessage message) async {
    try {
      await _localNotifications.show(
        DateTime.now().millisecondsSinceEpoch.remainder(1 << 31),
        message.notification?.title ?? 'Harvesta',
        message.notification?.body ?? '',
        const NotificationDetails(
          android: AndroidNotificationDetails(
            'harvesta_alerts',
            'Harvesta alerts',
            channelDescription: 'Order, verification and account updates',
            icon: '@mipmap/ic_launcher',
            importance: Importance.max,
            priority: Priority.high,
          ),
        ),
      );
    } catch (error) {
      debugPrint('Could not display Android notification: $error');
    }
  }

  void _openNotifications() {
    final uid = Session.user?.uid;
    if (uid == null) return;
    navigatorKey.currentState?.push(
      MaterialPageRoute(builder: (_) => NotificationsPage(uid: uid)),
    );
  }

  Future<void> _registerToken(String token) async {
    try {
      await ApiClient.instance.postJson(
        '/devices/register',
        body: {'token': token},
      );
    } catch (_) {
      // Best-effort; the server also re-registers on next login.
    }
  }
}
