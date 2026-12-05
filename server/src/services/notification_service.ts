import admin from 'firebase-admin';
import { firestore } from '../auth';

const db = firestore();

export type NotificationCategory = 'orders' | 'schedule' | 'verification' | 'payout' | 'admin';

export interface NotificationInput {
  title: string;
  body: string;
  /** Free-form routing data (e.g. orderId) delivered with the push. */
  data?: Record<string, string>;
  /** Category used to gate delivery against user preferences. */
  category?: NotificationCategory;
}

interface UserPrefsDoc {
  role?: string;
  prefs?: Record<string, unknown>;
}

/**
 * Loads a user's role and notification preferences. Missing users default to
 * an empty profile so callers can still attempt delivery.
 */
async function loadUser(uid: string): Promise<UserPrefsDoc> {
  const doc = await db.collection('users').doc(uid).get();
  if (!doc.exists) return {};
  const data = doc.data() ?? {};
  return { role: data.role as string | undefined, prefs: (data.prefs ?? {}) as Record<string, unknown> };
}

/**
 * Returns true when the user's saved preferences allow a category of alert.
 * `notifyOrders` gates order + schedule-adjacent updates; `notifySchedule`
 * gates recurring-delivery reminders. Verification/payout/admin alerts are
 * always delivered because they are account-critical.
 */
function prefsAllow(category: NotificationCategory, prefs: Record<string, unknown>): boolean {
  switch (category) {
    case 'orders':
      return prefs.notifyOrders !== false;
    case 'schedule':
      return prefs.notifySchedule !== false;
    default:
      return true;
  }
}

/**
 * Persists a notification in `notifications/{uid}/items` so the in-app list can
 * render history even when the device is offline or the push is not delivered.
 */
export async function recordNotification(
  uid: string,
  input: NotificationInput,
): Promise<void> {
  const data = input.data ?? {};
  await db.collection('notifications').doc(uid).collection('items').add({
    title: input.title,
    body: input.body,
    data,
    category: input.category ?? 'orders',
    read: false,
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
  });
}

/**
 * Sends a push to every registered device for a user and records the alert in
 * the in-app history. Delivery is best-effort: failures are logged but never
 * thrown so a notification can never break the triggering request.
 */
export async function notifyUser(uid: string, input: NotificationInput): Promise<void> {
  try {
    const user = await loadUser(uid);
    const category = input.category ?? 'orders';
    if (!prefsAllow(category, user.prefs ?? {})) return;

    await recordNotification(uid, { ...input, category });

    const devices = await db.collection('devices').doc(uid).get();
    const tokens = ((devices.data()?.tokens as string[] | undefined) ?? []).filter(Boolean);
    if (tokens.length === 0) return;

    const message: admin.messaging.MulticastMessage = {
      tokens,
      notification: { title: input.title, body: input.body },
      data: { category, ...(input.data ?? {}) },
      android: {
        priority: 'high',
        notification: {
          channelId: 'harvesta_alerts',
          icon: 'ic_stat_harvesta',
          color: '#2E7D32',
        },
      },
      apns: { payload: { aps: { sound: 'default' } } },
    };

    const response = await admin.messaging().sendEachForMulticast(message);
    if (response.failureCount > 0) {
      // Prune tokens that are permanently invalid to keep the list tidy.
      const stale: string[] = [];
      response.responses.forEach((r, i) => {
        if (!r.success) {
          const code = r.error?.code;
          if (
            code === 'messaging/registration-token-not-registered' ||
            code === 'messaging/invalid-registration-token'
          ) {
            stale.push(tokens[i]);
          }
        }
      });
      if (stale.length > 0) {
        await db
          .collection('devices')
          .doc(uid)
          .update({ tokens: admin.firestore.FieldValue.arrayRemove(...stale) });
      }
    }
  } catch (error) {
    console.error(`notifyUser(${uid}) failed:`, error instanceof Error ? error.message : error);
  }
}

/** Queues notification work without making the triggering API request wait for FCM. */
export function notifyUserInBackground(
  uid: string,
  input: NotificationInput,
): void {
  setImmediate(() => {
    void notifyUser(uid, input);
  });
}

/** Notifies every admin account. Used for verification and payout queues. */
export async function notifyAdmins(input: NotificationInput): Promise<void> {
  try {
    const snap = await db.collection('users').where('role', '==', 'admin').get();
    await Promise.all(snap.docs.map((d) => notifyUser(d.id, input)));
  } catch (error) {
    console.error('notifyAdmins failed:', error instanceof Error ? error.message : error);
  }
}

/** Queues admin notification fan-out independently from the triggering request. */
export function notifyAdminsInBackground(input: NotificationInput): void {
  setImmediate(() => {
    void notifyAdmins(input);
  });
}