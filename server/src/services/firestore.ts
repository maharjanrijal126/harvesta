import admin from 'firebase-admin';
import { firestore } from '../auth';

export const db = firestore();

export type PayoutStatus = 'requested' | 'approved' | 'paid' | 'rejected';

export interface PayoutRequestDoc {
  farmerId: string;
  amount: number;
  status: PayoutStatus;
  createdAt: FirebaseFirestore.FieldValue | Date;
  updatedAt?: Date;
  paidAt?: Date;
}

export class PayoutConflict extends Error {}

export async function createPayoutRequest(
  farmerId: string,
  amount: number,
): Promise<string> {
  const ref = db.collection('payout_requests').doc();
  await db.runTransaction(async (transaction) => {
    const ordersQuery = db.collection('orders').where('supplierId', '==', farmerId);
    const payoutsQuery = db
      .collection('payout_requests')
      .where('farmerId', '==', farmerId);
    const [orders, payouts] = await Promise.all([
      transaction.get(ordersQuery),
      transaction.get(payoutsQuery),
    ]);

    const eligible = orders.docs
      .map((doc) => doc.data())
      .filter(
        (order) => order.status === 'delivered' && order.paymentStatus === 'paid',
      );
    const gross = eligible.reduce(
      (total, order) => total + Number(order.subtotal ?? 0),
      0,
    );
    const earned = gross * 0.97;
    const reserved = payouts.docs
      .map((doc) => doc.data())
      .filter((payout) => payout.status !== 'rejected')
      .reduce((total, payout) => total + Number(payout.amount ?? 0), 0);
    const available = Math.max(0, earned - reserved);

    if (amount <= 0 || amount > available + 0.01) {
      throw new PayoutConflict(
        `requested payout exceeds the available paid-and-delivered balance of NPR ${available.toFixed(2)}`,
      );
    }

    transaction.create(ref, {
      farmerId,
      amount,
      status: 'requested',
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
    });
  });
  return ref.id;
}

export async function getPayoutRequest(id: string) {
  const doc = await db.collection('payout_requests').doc(id).get();
  if (!doc.exists) return null;
  return { id, ...doc.data() };
}

export async function updatePayoutStatus(
  id: string,
  status: PayoutStatus,
): Promise<void> {
  const data: Record<string, unknown> = { status, updatedAt: new Date() };
  if (status === 'paid') data.paidAt = new Date();
  await db.collection('payout_requests').doc(id).update(data);
}

export async function setUserVerification(
  uid: string,
  status: 'pending' | 'verified' | 'rejected',
): Promise<void> {
  await db.collection('users').doc(uid).update({
    verificationStatus: status,
    updatedAt: new Date(),
  });
}

export async function setOrderStatus(id: string, status: string): Promise<void> {
  await db.collection('orders').doc(id).update({ status, updatedAt: new Date() });
}

export async function setOrderPaymentStatus(
  id: string,
  paymentStatus: 'unpaid' | 'due' | 'paid' | 'failed' | 'cancelled',
): Promise<boolean> {
  const ref = db.collection('orders').doc(id);
  return db.runTransaction(async (transaction) => {
    const doc = await transaction.get(ref);
    if (!doc.exists) throw new Error(`Order ${id} not found`);
    if (doc.data()?.paymentStatus === paymentStatus) return false;
    transaction.update(ref, { paymentStatus, updatedAt: new Date() });
    return true;
  });
}

export async function getOrder(id: string) {
  const doc = await db.collection('orders').doc(id).get();
  if (!doc.exists) return null;
  return { id, ...doc.data() } as Record<string, unknown> & { id: string };
}

// ---------- payment bookings (eSewa Intent) ----------

export interface PaymentBookingDoc {
  orderId: string;
  bookingId: string;
  correlationId: string;
  deeplink: string;
  amount: number;
  status: 'BOOKED' | 'SUCCESS' | 'PENDING' | 'FAILED' | 'CANCELED' | 'REVERTED';
  createdAt: FirebaseFirestore.FieldValue | Date;
  updatedAt?: Date;
}

export async function createPaymentBooking(
  orderId: string,
  bookingId: string,
  correlationId: string,
  deeplink: string,
  amount: number,
): Promise<void> {
  await db.collection('payment_bookings').doc(orderId).set({
    orderId,
    bookingId,
    correlationId,
    deeplink,
    amount,
    status: 'BOOKED',
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
  });
}

export async function getPaymentBooking(orderId: string) {
  const doc = await db.collection('payment_bookings').doc(orderId).get();
  if (!doc.exists) return null;
  return { id: doc.id, ...doc.data() } as PaymentBookingDoc & { id: string };
}

export async function updatePaymentBookingStatus(
  orderId: string,
  status: PaymentBookingDoc['status'],
): Promise<void> {
  await db.collection('payment_bookings').doc(orderId).update({
    status,
    updatedAt: new Date(),
  });
}

export async function getPaymentBookingByBookingId(bookingId: string) {
  const snap = await db
    .collection('payment_bookings')
    .where('bookingId', '==', bookingId)
    .limit(1)
    .get();
  if (snap.empty) return null;
  const doc = snap.docs[0];
  return { id: doc.id, ...doc.data() } as PaymentBookingDoc & { id: string };
}
