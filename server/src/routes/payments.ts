import { Router } from 'express';
import crypto from 'crypto';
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

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

router.get('/esewa-test/checkout', (req, res) => {
  const orderId = typeof req.query.orderId === 'string' ? req.query.orderId : '';
  const amount = Number(req.query.amount);
  if (!orderId || !Number.isFinite(amount) || amount <= 0) {
    res.status(400).send('Invalid eSewa test checkout');
    return;
  }

  const productCode = process.env.ESEWA_TEST_PRODUCT_CODE?.trim() || 'EPAYTEST';
  const secret = process.env.ESEWA_TEST_SECRET?.trim() || '';
  if (!secret) {
    res.status(503).send('eSewa test secret is not configured');
    return;
  }

  const transactionUuid = `HV-${orderId}-${Date.now()}`.replace(/[^A-Za-z0-9-]/g, '-');
  const totalAmount = amount.toFixed(2);
  const signedFieldNames = 'total_amount,transaction_uuid,product_code';
  const message = `total_amount=${totalAmount},transaction_uuid=${transactionUuid},product_code=${productCode}`;
  const signature = crypto.createHmac('sha256', secret).update(message).digest('base64');
  const publicBaseUrl =
    process.env.ESEWA_PUBLIC_BASE_URL?.trim() || `http://192.168.1.6:8080`;
  const successUrl = `${publicBaseUrl}/payment/success`;
  const failureUrl = `${publicBaseUrl}/payments/esewa-test/failure`;

  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; form-action 'self' https://rc-epay.esewa.com.np; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'",
  );
  res.type('html').send(`<!doctype html>
<html>
  <head>
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Harvesta eSewa UAT Payment</title>
  </head>
  <body style="font-family:sans-serif;text-align:center;padding:48px 16px">
    <p>Opening eSewa UAT checkout...</p>
    <form id="esewa-form" action="https://rc-epay.esewa.com.np/api/epay/main/v2/form" method="POST">
      <input type="hidden" name="amount" value="${escapeHtml(totalAmount)}">
      <input type="hidden" name="tax_amount" value="0">
      <input type="hidden" name="total_amount" value="${escapeHtml(totalAmount)}">
      <input type="hidden" name="transaction_uuid" value="${escapeHtml(transactionUuid)}">
      <input type="hidden" name="product_code" value="${escapeHtml(productCode)}">
      <input type="hidden" name="product_service_charge" value="0">
      <input type="hidden" name="product_delivery_charge" value="0">
      <input type="hidden" name="success_url" value="${escapeHtml(successUrl)}">
      <input type="hidden" name="failure_url" value="${escapeHtml(failureUrl)}">
      <input type="hidden" name="signed_field_names" value="${escapeHtml(signedFieldNames)}">
      <input type="hidden" name="signature" value="${escapeHtml(signature)}">
      <button type="submit">Continue to eSewa UAT</button>
    </form>
    <script>document.getElementById('esewa-form').submit();</script>
  </body>
</html>`);
});

router.get('/esewa-test/failure', (_req, res) => {
  res.type('html').send('<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><title>Payment failed</title></head><body style="font-family:sans-serif;text-align:center;padding:48px 16px"><h1>eSewa UAT payment failed or was cancelled</h1><p>Return to Harvesta and check the order status.</p></body></html>');
});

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
  if ((process.env.ESEWA_ENV?.trim().toLowerCase() || 'sandbox') === 'sandbox') {
    const transactionUuid = `HV-${orderId}-${Date.now()}`.replace(/[^A-Za-z0-9-]/g, '-');
    const publicBaseUrl =
      process.env.ESEWA_PUBLIC_BASE_URL?.trim() || 'http://192.168.1.6:8080';
    const deeplink = `${publicBaseUrl}/payments/esewa-test/checkout?orderId=${encodeURIComponent(orderId)}&amount=${encodeURIComponent(total.toFixed(2))}`;
    await createPaymentBooking(orderId, transactionUuid, transactionUuid, deeplink, total);
    res.json({
      ok: true,
      orderId,
      provider: 'esewa',
      status: 'booked',
      bookingId: transactionUuid,
      deeplink,
      correlationId: transactionUuid,
      amount: total,
    });
    return;
  }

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
