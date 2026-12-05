import 'dart:async';

import 'package:flutter/material.dart';

import '../core/theme.dart';
import '../core/widgets.dart';
import '../models/models.dart';
import '../services/db.dart';
import '../services/session.dart';
import 'business/order_pages.dart';
import 'farmer/farmer_pages.dart';

/// Navigates to the screen matching a notification payload (such as an order).
/// Returns true when a destination route was pushed.
bool openNotificationTarget(
  NavigatorState navigator,
  Map<String, dynamic> data,
) {
  final orderId = data['orderId']?.toString().trim() ?? '';
  if (orderId.isEmpty) return false;
  final role = Session.user?.role;
  if (role == 'farmer') {
    navigator.push(
      MaterialPageRoute(
        builder: (_) => CollectionDetailsPage(orderId: orderId),
      ),
    );
    return true;
  }
  if (role == 'business') {
    navigator.push(
      MaterialPageRoute(
        builder: (_) => BusinessOrderDetailsPage(orderId: orderId),
      ),
    );
    return true;
  }
  return false;
}

/// Formats a timestamp as a short relative string (e.g. "5m", "3h", "2d").
String _timeAgo(DateTime t) {
  final d = DateTime.now().difference(t);
  if (d.inMinutes < 1) return 'now';
  if (d.inMinutes < 60) return '${d.inMinutes}m';
  if (d.inHours < 24) return '${d.inHours}h';
  if (d.inDays < 7) return '${d.inDays}d';
  return '${d.inDays ~/ 7}w';
}

IconData _iconFor(String category) {
  switch (category) {
    case 'verification':
      return Icons.verified_outlined;
    case 'payout':
      return Icons.account_balance_wallet_outlined;
    case 'schedule':
      return Icons.event_repeat_outlined;
    case 'admin':
      return Icons.admin_panel_settings_outlined;
    default:
      return Icons.inventory_2_outlined;
  }
}

/// Full in-app notification list. Reading a notification marks it read.
class NotificationsPage extends StatelessWidget {
  const NotificationsPage({super.key, required this.uid});
  final String uid;

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(
      title: const HLogo(),
      centerTitle: false,
      actions: [
        TextButton.icon(
          onPressed: () async {
            await Db.markAllNotificationsRead(uid);
            if (context.mounted) snack(context, 'All marked as read.');
          },
          icon: const Icon(Icons.done_all, size: 18),
          label: const Text('Read all'),
        ),
      ],
    ),
    body: Live<List<AppNotification>>(
      create: () => Db.watchNotifications(uid),
      builder: (context, items) {
        if (items.isEmpty) {
          return const Center(
            child: EmptyState(
              'No notifications yet.',
              icon: Icons.notifications_none,
              center: true,
            ),
          );
        }
        return ListView.builder(
          padding: const EdgeInsets.fromLTRB(16, 8, 16, 24),
          itemCount: items.length,
          itemBuilder: (context, i) {
            final n = items[i];
            final hasOrderTarget =
                (n.data['orderId']?.trim().isNotEmpty ?? false) &&
                (Session.user?.role == 'business' ||
                    Session.user?.role == 'farmer');
            return HCard(
              accent: n.read ? null : HColors.forest,
              onTap: () {
                if (!n.read) {
                  unawaited(Db.markNotificationRead(uid, n.id));
                }
                openNotificationTarget(Navigator.of(context), n.data);
              },
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Container(
                    width: 38,
                    height: 38,
                    alignment: Alignment.center,
                    decoration: BoxDecoration(
                      color: HColors.lime,
                      borderRadius: BorderRadius.circular(10),
                    ),
                    child: Icon(_iconFor(n.category), size: 20),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            Expanded(
                              child: Text(
                                n.title,
                                style: TextStyle(
                                  fontWeight: n.read
                                      ? FontWeight.w600
                                      : FontWeight.w800,
                                ),
                              ),
                            ),
                            const SizedBox(width: 8),
                            Text(
                              _timeAgo(n.createdAt),
                              style: const TextStyle(
                                color: HColors.muted,
                                fontSize: 11,
                              ),
                            ),
                            if (hasOrderTarget) ...[
                              const SizedBox(width: 4),
                              const Icon(
                                Icons.chevron_right,
                                size: 16,
                                color: HColors.muted,
                              ),
                            ],
                          ],
                        ),
                        const SizedBox(height: 2),
                        Text(
                          n.body,
                          style: const TextStyle(
                            color: HColors.muted,
                            fontSize: 12.5,
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            );
          },
        );
      },
    ),
  );
}

/// App-bar bell that shows an unread badge and opens [NotificationsPage].
class NotificationBell extends StatelessWidget {
  const NotificationBell({super.key, required this.uid});
  final String uid;

  @override
  Widget build(BuildContext context) => Live<List<AppNotification>>(
    create: () => Db.watchNotifications(uid),
    builder: (context, items) {
      final unread = items.where((n) => !n.read).length;
      return IconButton(
        tooltip: 'Notifications',
        onPressed: () => Navigator.of(
          context,
        ).push(MaterialPageRoute(builder: (_) => NotificationsPage(uid: uid))),
        icon: Badge(
          isLabelVisible: unread > 0,
          label: Text('$unread'),
          child: const Icon(Icons.notifications_none),
        ),
      );
    },
  );
}
