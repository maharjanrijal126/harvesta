import crypto from 'crypto';

/**
 * eSewa Intent Payment integration.
 *
 * Flow:
 *   1. Flutter calls POST /payments/initiate {orderId, provider: 'esewa'}
 *   2. Server books the payment via eSewa Intent /book API → gets booking_id + deeplink
 *   3. Server returns {booking_id, deeplink} to Flutter
 *   4. Flutter opens deeplink (eSewa app via custom scheme, or app store fallback)
 *   5. User authenticates in eSewa app, pays, returns to redirect_url
 *   6. eSewa POSTs callback to server callback_url with signed status
 *   7. Server verifies signature, marks order paid (idempotent on booking_id)
 *   8. Flutter order stream updates live (order doc in Firestore)
 *
 * Env:
 *   ESEWA_ACCESS_KEY — development: LB0REg8HUSw3MTYrI1s6JTE8Kyc6JyAqJiA3MQ==
 *   ESEWA_ENV — 'sandbox' | 'production' (affects base URL only; Intent API URL is fixed)
 *   ESEWA_CALLBACK_URL — public URL eSewa posts status to (e.g. https://api.harvesta.app/payments/webhook/esewa)
 *   ESEWA_REDIRECT_URL — URL user returns to after payment (e.g. https://harvesta.app/payment/success)
 */

const ESEWA_BOOK_URL =
  'https://rc-checkout.esewa.com.np/api/client/intent/payment/book';
const ESEWA_STATUS_URL =
  'https://rc-checkout.esewa.com.np/api/client/intent/payment/status';
const ESEWA_CANCEL_URL =
  'https://rc-checkout.esewa.com.np/api/client/intent/payment/cancel';

const PRODUCT_CODE = 'INTENT';
const REQUEST_TIMEOUT_MS = 15_000;

function generateSignature(
  accessKey: string,
  signedFieldNames: string,
  values: Record<string, string>,
): string {
  const message = signedFieldNames
    .split(',')
    .map((name) => `${name}=${values[name] ?? ''}`)
    .join(',');
  return crypto.createHmac('sha256', accessKey).update(message).digest('base64');
}

export interface EsewaBookResult {
  bookingId: string;
  deeplink: string;
  correlationId: string;
}

export interface EsewaStatusResult {
  bookingId: string;
  status: 'BOOKED' | 'SUCCESS' | 'PENDING' | 'FAILED' | 'CANCELED' | 'REVERTED';
  transactionId?: string;
  referenceCode?: string;
  updatedAt?: string;
}

export async function bookEsewaPayment({
  orderId,
  amount,
  accessKey,
  callbackUrl,
  redirectUrl,
  customerId,
  remarks,
}: {
  orderId: string;
  amount: number;
  accessKey: string;
  callbackUrl: string;
  redirectUrl: string;
  customerId?: string;
  remarks?: string;
}): Promise<EsewaBookResult> {
  const transactionUuid = `HV-${orderId}-${Date.now()}`;
  const signedFieldNames = 'product_code,amount,transaction_uuid';
  const signature = generateSignature(accessKey, signedFieldNames, {
    product_code: PRODUCT_CODE,
    amount: amount.toFixed(2),
    transaction_uuid: transactionUuid,
  });

  const body = {
    product_code: PRODUCT_CODE,
    amount: amount.toFixed(2),
    transaction_uuid: transactionUuid,
    signed_field_names: signedFieldNames,
    signature,
    callback_url: callbackUrl,
    redirect_url: redirectUrl,
    properties: {
      customer_id: customerId ?? orderId,
      remarks: remarks ?? `Harvesta order ${orderId}`,
    },
  };

  const resp = await fetch(ESEWA_BOOK_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`eSewa book failed (${resp.status}): ${text}`);
  }

  const data = (await resp.json()) as {
    code: string;
    data: { booking_id: string; deeplink: string; correlation_id: string };
    message: string;
  };

  if (data.code !== 'IP-201') {
    throw new Error(`eSewa book failed: ${data.message}`);
  }

  return {
    bookingId: data.data.booking_id,
    deeplink: data.data.deeplink,
    correlationId: data.data.correlation_id,
  };
}

export async function checkEsewaStatus({
  bookingId,
  productCode,
  correlationId,
  accessKey,
}: {
  bookingId: string;
  productCode: string;
  correlationId: string;
  accessKey: string;
}): Promise<EsewaStatusResult> {
  const signedFieldNames = 'booking_id,product_code,correlation_id';
  const signature = generateSignature(accessKey, signedFieldNames, {
    booking_id: bookingId,
    product_code: productCode,
    correlation_id: correlationId,
  });

  const body = {
    booking_id: bookingId,
    product_code: productCode,
    correlation_id: correlationId,
    signed_field_names: signedFieldNames,
    signature,
  };

  const resp = await fetch(ESEWA_STATUS_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`eSewa status failed (${resp.status}): ${text}`);
  }

  const data = (await resp.json()) as {
    code: string;
    data: {
      booking_id: string;
      product_code: string;
      status: string;
      correlation_id: string;
      transaction_id?: string;
      reference_code?: string;
      updated_at?: string;
    };
    message: string;
  };

  if (data.code !== 'IP-201') {
    throw new Error(`eSewa status failed: ${data.message}`);
  }

  return {
    bookingId: data.data.booking_id,
    status: data.data.status as
      | 'BOOKED'
      | 'SUCCESS'
      | 'PENDING'
      | 'FAILED'
      | 'CANCELED'
      | 'REVERTED',
    transactionId: data.data.transaction_id,
    referenceCode: data.data.reference_code,
    updatedAt: data.data.updated_at,
  };
}

export function verifyEsewaCallbackSignature(
  accessKey: string,
  params: Record<string, string | string[] | undefined>,
): boolean {
  const signatureRaw = params.signature;
  const signature = Array.isArray(signatureRaw) ? signatureRaw[0] : signatureRaw;
  if (!signature) return false;

  const signedFieldNamesRaw = params.signed_field_names;
  const signedFieldNames = Array.isArray(signedFieldNamesRaw)
    ? signedFieldNamesRaw[0]
    : signedFieldNamesRaw ?? '';
  const fields: Record<string, string> = {};
  for (const name of signedFieldNames.split(',')) {
    const raw = params[name];
    fields[name] = Array.isArray(raw) ? raw[0] : raw ?? '';
  }

  const expected = generateSignature(accessKey, signedFieldNames, fields);
  const actualBytes = Buffer.from(String(signature));
  const expectedBytes = Buffer.from(expected);
  return (
    actualBytes.length === expectedBytes.length &&
    crypto.timingSafeEqual(actualBytes, expectedBytes)
  );
}

export function extractEsewaOrderIdFromCallback(params: Record<string, string | string[] | undefined>): string | null {
  const raw = params.transaction_uuid;
  const transactionUuid = Array.isArray(raw) ? raw[0] : raw ?? '';
  const match = transactionUuid.match(/^HV-(.+)-\d+$/);
  return match ? match[1] : null;
}
