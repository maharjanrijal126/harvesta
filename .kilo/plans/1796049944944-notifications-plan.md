# Plan: Add all necessary notifications

## Context
Harvesta is a Flutter B2B produce app (business/farmer/admin) backed by Firebase + Node backend. FCM device token registration exists (`lib/services/push_tokens.dart`) but delivery is stubbed (`server/src/routes/notifications.ts`, `devices.ts`). No in-app notification list or triggers.

## Notification events needed
- Business: order confirmed/collected/delivered/declined/cancelled; scheduled delivery reminders.
- Farmer: new order received; verification approved/rejected; payout processed.
- Admin: new verification submission; new payout request.

## Implementation steps
1. Server: implement FCM delivery in `/notifications/send` using firebase-admin messaging; store device tokens in Firestore `devices/{uid}` (update `devices.ts`).
2. Server: auto-trigger notifications on order status change, verification decision, payout processing (add hooks in relevant routes or Firestore triggers).
3. Flutter: add in-app notifications collection reader + UI badge/list; handle foreground/background FCM messages; navigate on tap.
4. Respect user prefs (`notifyOrders`, `notifySchedule`).
5. Persist notification history in `notifications/{uid}/items`.

## Validation
- Device receives push for each event; in-app list updates; prefs respected.
- `flutter analyze` clean; server `tsc` build clean.
