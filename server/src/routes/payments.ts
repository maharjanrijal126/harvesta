import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, AuthedRequest } from '../auth';
import { getOrder, createPaymentBooking, getPaymentBooking, updatePaymentBookingStatus, getPaymentBookingByBookingId, setOrderPaymentStatus } from '../services/firestore';
import { notifyUserInBackground } from '../services/notification_service';
import {
  bookEsewaPayment,
  checkEsewaStatus,
  verifyEsewaCallbackSignature,
} from '../services/payments/esewa';

const router = Router();

/** Notifies both parties that an order's payment has been received. */
function notifyOrderPaid(orderId: string): void {
  setImmediate(() => {
    void notifyOrderPaidNow(orderId).catch((error) => {
      console.error('Could not queue payment notifications:', error);
    });
  });
}

async function notifyOrderPaidNow(orderId: string): Promise<void> {
  const order = await getOrder(orderId);
  if (!order) return;
  const data = { orderId, type: 'order', status: 'paid' };
  const businessId = order.businessId as string | undefined;
  const supplierId = order.supplierId as string | undefined;
  const targets = [businessId, supplierId].filter((v): v is string => Boolean(v));
  for (const uid of targets) {
    notifyUserInBackground(uid, {
      title: 'Payment received',
      body: `Payment for order #${(order.number as string | undefined) ?? orderId} was successful.`,
      data,
      category: 'orders',
    });
  }
}

const initiateSchema = z.object({
  orderId: z.string().min(1),
  provider: z.enum(['esewa', 'khalti', 'connectips']),
});

router.post('/initiate', requireAuth, async (req: AuthedRequest, res) => {
  const parse = initiateSchema.safeParse(req.body);
  if (!parse.success) {
    res.status(400).json({ error: 'invalid body', issues: parse.error.flatten() });
    return;
  }
  const { orderId, provider } = parse.data;

  if (provider !== 'esewa') {
    res.json({
      ok: true,
      orderId,
      provider,
      status: 'pending',
      message: `Payment provider ${provider} not yet configured`,
    });
    return;
  }

  const order = await getOrder(orderId);
  if (!order) {
    res.status(404).json({ error: 'order not found' });
    return;
  }
  if (order.businessId !== req.uid) {
    res.status(403).json({ error: 'not your order' });
    return;
  }
  if (order.payment !== 'eSewa') {
    res.status(400).json({ error: 'order is not set to eSewa payment' });
    return;
  }
  if (order.status !== 'confirmed') {
    res.status(409).json({ error: 'supplier must accept the order before payment' });
    return;
  }

  const total = typeof order.total === 'number' ? order.total : 0;
  const accessKey = process.env.ESEWA_ACCESS_KEY ?? '';
  if (!accessKey) {
    res.status(503).json({
      ok: true,
      orderId,
      provider: 'esewa',
      status: 'pending',
      message: 'eSewa not configured; set ESEWA_ACCESS_KEY',
    });
    return;
  }

  const callbackUrl =
    process.env.ESEWA_CALLBACK_URL?.trim() ||
    `${req.protocol}://${req.get('host')}/payments/webhook/esewa`;
  const redirectUrl =
    process.env.ESEWA_REDIRECT_URL?.trim() ||
    `${req.protocol}://${req.get('host')}/payment/success`;

  let booking;
  try {
    booking = await bookEsewaPayment({
      orderId,
      amount: total,
      accessKey,
      callbackUrl,
      redirectUrl,
      customerId: typeof order.businessId === 'string' ? order.businessId : orderId,
      remarks: `Harvesta order ${orderId}`,
    });
  } catch (e) {
    res.status(503).json({
      ok: false,
      orderId,
      provider: 'esewa',
      status: 'error',
      message: e instanceof Error ? e.message : 'eSewa booking failed',
    });
    return;
  }

  await createPaymentBooking(orderId, booking.bookingId, booking.correlationId, booking.deeplink, total);

  res.json({
    ok: true,
    orderId,
    provider: 'esewa',
    status: 'booked',
    bookingId: booking.bookingId,
    deeplink: booking.deeplink,
    correlationId: booking.correlationId,
    amount: total,
  });
});

router.post('/status', requireAuth, async (req: AuthedRequest, res) => {
  const parse = z.object({ orderId: z.string().min(1) }).safeParse(req.body);
  if (!parse.success) {
    res.status(400).json({ error: 'orderId required' });
    return;
  }
  const { orderId } = parse.data;

  const order = await getOrder(orderId);
  if (!order) {
    res.status(404).json({ error: 'order not found' });
    return;
  }
  if (order.businessId !== req.uid) {
    res.status(403).json({ error: 'not your order' });
    return;
  }

  const booking = await getPaymentBooking(orderId);
  if (!booking) {
    res.status(404).json({ error: 'payment booking not found' });
    return;
  }

  const accessKey = process.env.ESEWA_ACCESS_KEY ?? '';
  if (!accessKey) {
    res.status(503).json({ error: 'esewa not configured' });
    return;
  }

  try {
    const status = await checkEsewaStatus({
      bookingId: booking.bookingId,
      productCode: 'INTENT',
      correlationId: booking.correlationId,
      accessKey,
    });

    if (status.status === 'SUCCESS') {
      const transitioned = await setOrderPaymentStatus(orderId, 'paid');
      if (transitioned) {
        await notifyOrderPaid(orderId);
      }
      await updatePaymentBookingStatus(orderId, 'SUCCESS');
    } else if (['FAILED', 'CANCELED', 'REVERTED'].includes(status.status)) {
      await updatePaymentBookingStatus(orderId, status.status);
      await setOrderPaymentStatus(
        orderId,
        status.status === 'FAILED' ? 'failed' : 'cancelled',
      );
    }

    res.json({ ok: true, orderId, bookingId: booking.bookingId, status: status.status, transactionId: status.transactionId, referenceCode: status.referenceCode });
  } catch (e) {
    res.status(503).json({
      ok: false,
      orderId,
      error: e instanceof Error ? e.message : 'status check failed',
    });
  }
});

router.post('/webhook/esewa', async (req, res) => {
  const accessKey = process.env.ESEWA_ACCESS_KEY ?? '';
  if (!accessKey) {
    res.status(503).json({ error: 'esewa not configured' });
    return;
  }

  const params: Record<string, string | string[] | undefined> = {
    ...(req.query as Record<string, string | string[]>),
    ...(req.body as Record<string, string | string[]>),
  };

  if (!verifyEsewaCallbackSignature(accessKey, params)) {
    res.status(400).json({ error: 'invalid eSewa callback signature' });
    return;
  }

  const statusRaw = params.status;
  const status = Array.isArray(statusRaw) ? statusRaw[0] : statusRaw ?? '';
  const bookingIdRaw = params.booking_id;
  const bookingId = Array.isArray(bookingIdRaw) ? bookingIdRaw[0] : bookingIdRaw ?? '';
  const referenceCodeRaw = params.reference_code;
  const referenceCode = Array.isArray(referenceCodeRaw) ? referenceCodeRaw[0] : referenceCodeRaw ?? '';

  // Find the order by booking_id
  const booking = await getPaymentBookingByBookingId(bookingId);
  if (!booking) {
    res.status(404).json({ error: 'booking not found' });
    return;
  }

  const orderId = booking.orderId;

  // Idempotent: only transition once.
  const current = typeof booking.status === 'string' ? booking.status : '';
  if (current === status) {
    res.status(200).json({ ok: true, orderId, status, message: 'already processed' });
    return;
  }

  try {
    if (status === 'SUCCESS') {
      const transitioned = await setOrderPaymentStatus(orderId, 'paid');
      if (transitioned) {
        await notifyOrderPaid(orderId);
      }
    } else if (status === 'FAILED' || status === 'CANCELED' || status === 'REVERTED') {
      await setOrderPaymentStatus(
        orderId,
        status === 'FAILED' ? 'failed' : 'cancelled',
      );
    }
    await updatePaymentBookingStatus(orderId, status as 'BOOKED' | 'SUCCESS' | 'PENDING' | 'FAILED' | 'CANCELED' | 'REVERTED');
    res.status(200).json({ ok: true, orderId, bookingId, status, referenceCode });
  } catch {
    res.status(500).json({ error: 'failed to update payment status' });
  }
});

export default router;
