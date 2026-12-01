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

export async function createPayoutRequest(
  farmerId: string,
  amount: number,
): Promise<string> {
  const ref = await db.collection('payout_requests').add({
    farmerId,
    amount,
    status: 'requested',
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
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
