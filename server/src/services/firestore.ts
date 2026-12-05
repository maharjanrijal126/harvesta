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

export interface PayoutRequestSummaryItem {
  id: string;
  farmerId: string;
  farmerName?: string;
  farmName?: string;
  farmerPhone?: string;
  amount: number;
  status: PayoutStatus;
  createdAt: string | null;
  updatedAt: string | null;
  paidAt: string | null;
}

export interface FarmerPayoutSummary {
  gross: number;
  fee: number;
  earned: number;
  reserved: number;
  available: number;
  payouts: PayoutRequestSummaryItem[];
}

export class PayoutConflict extends Error {}

function toIsoDate(value: unknown): string | null {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof (value as { toDate?: () => Date }).toDate === 'function') {
    return (value as { toDate: () => Date }).toDate().toISOString();
  }
  if (typeof value === 'string') return value;
  return null;
}

function serializePayoutDoc(
  id: string,
  data: FirebaseFirestore.DocumentData,
): PayoutRequestSummaryItem {
  return {
    id,
    farmerId: String(data.farmerId ?? ''),
    amount: Number(data.amount ?? 0),
    status: (data.status as PayoutStatus) ?? 'requested',
    createdAt: toIsoDate(data.createdAt),
    updatedAt: toIsoDate(data.updatedAt),
    paidAt: toIsoDate(data.paidAt),
  };
}

function computeFarmerPayoutSummary(
  orders: FirebaseFirestore.QuerySnapshot,
  payouts: FirebaseFirestore.QuerySnapshot,
): FarmerPayoutSummary {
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
  const fee = gross - earned;
  const payoutItems = payouts.docs
    .map((doc) => serializePayoutDoc(doc.id, doc.data()))
    .sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''));
  const reserved = payoutItems
    .filter((payout) => payout.status !== 'rejected')
    .reduce((total, payout) => total + payout.amount, 0);
  const available = Math.max(0, earned - reserved);
  return { gross, fee, earned, reserved, available, payouts: payoutItems };
}

export async function getFarmerPayoutSummary(
  farmerId: string,
): Promise<FarmerPayoutSummary> {
  const [orders, payouts] = await Promise.all([
    db.collection('orders').where('supplierId', '==', farmerId).get(),
    db.collection('payout_requests').where('farmerId', '==', farmerId).get(),
  ]);
  return computeFarmerPayoutSummary(orders, payouts);
}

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

    const { available } = computeFarmerPayoutSummary(orders, payouts);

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

export async function listAllPayoutRequests(): Promise<
  PayoutRequestSummaryItem[]
> {
  const snapshot = await db.collection('payout_requests').get();
  const items = snapshot.docs
    .map((doc) => serializePayoutDoc(doc.id, doc.data()))
    .sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''));

  const farmerIds = [...new Set(items.map((item) => item.farmerId).filter(Boolean))];
  if (farmerIds.length === 0) return items;

  const farmerRefs = farmerIds.map((uid) => db.collection('users').doc(uid));
  const farmerDocs = await db.getAll(...farmerRefs);
  const farmersById = new Map<string, FirebaseFirestore.DocumentData>();
  for (const doc of farmerDocs) {
    if (doc.exists) {
      farmersById.set(doc.id, doc.data() ?? {});
    }
  }

  return items.map((item) => {
    const farmer = farmersById.get(item.farmerId);
    return {
      ...item,
      farmerName: farmer ? String(farmer.name ?? '') : '',
      farmName: farmer ? String(farmer.farmName ?? '') : '',
      farmerPhone: farmer ? String(farmer.phone ?? '') : '',
    };
  });
}

export async function getPayoutRequest(id: string) {
  const doc = await db.collection('payout_requests').doc(id).get();
  if (!doc.exists) return null;
  return { id, ...doc.data() };
}

const ALLOWED_PAYOUT_TRANSITIONS: Record<PayoutStatus, Set<PayoutStatus>> = {
  requested: new Set(['approved', 'paid', 'rejected']),
  approved: new Set(['paid', 'rejected']),
  paid: new Set(),
  rejected: new Set(),
};

export async function updatePayoutStatus(
  id: string,
  status: PayoutStatus,
): Promise<{ farmerId: string; amount: number; status: PayoutStatus }> {
  const ref = db.collection('payout_requests').doc(id);
  return db.runTransaction(async (transaction) => {
    const doc = await transaction.get(ref);
    if (!doc.exists) {
      throw new PayoutConflict('payout request not found');
    }
    const existing = doc.data() ?? {};
    const currentStatus = (existing.status as PayoutStatus) ?? 'requested';
    if (currentStatus === status) {
      return {
        farmerId: String(existing.farmerId ?? ''),
        amount: Number(existing.amount ?? 0),
        status,
      };
    }
    const allowed = ALLOWED_PAYOUT_TRANSITIONS[currentStatus] ?? new Set();
    if (!allowed.has(status)) {
      throw new PayoutConflict(
        `cannot transition payout from ${currentStatus} to ${status}`,
      );
    }

    const data: Record<string, unknown> = {
      status,
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    };
    if (status === 'paid') {
      data.paidAt = admin.firestore.FieldValue.serverTimestamp();
    }
    transaction.update(ref, data);
    return {
      farmerId: String(existing.farmerId ?? ''),
      amount: Number(existing.amount ?? 0),
      status,
    };
  });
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
