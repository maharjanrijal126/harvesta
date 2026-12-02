import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole, AuthedRequest } from '../auth';
import { notifyUserInBackground } from '../services/notification_service';
import { getOrder } from '../services/firestore';

const router = Router();

const sendSchema = z.object({
  uid: z.string().min(1),
  title: z.string().min(1),
  body: z.string().min(1),
  data: z.record(z.string(), z.string()).optional().default({}),
});

router.post('/send', requireAuth, requireRole('admin'), async (req: AuthedRequest, res) => {
  const parse = sendSchema.safeParse(req.body);
  if (!parse.success) {
    res.status(400).json({ error: 'invalid body', issues: parse.error.flatten() });
    return;
  }
  const { uid, title, body, data } = parse.data;

  res.json({ ok: true, uid, title, body, data, status: 'sent' });
  notifyUserInBackground(uid, { title, body, data, category: 'admin' });
});

const orderStatusSchema = z.object({
  orderId: z.string().min(1),
  status: z.enum(['pending', 'confirmed', 'collected', 'delivered', 'declined', 'cancelled']),
});

function orderCopy(status: string, order: Record<string, unknown>): { title: string; body: string } {
  const number = (order.number as string | undefined) ?? '';
  const business = (order.businessName as string | undefined) ?? 'A buyer';
  const supplier = (order.supplierName as string | undefined) ?? 'the supplier';
  switch (status) {
    case 'pending':
      return { title: `New order #${number}`, body: `${business} placed a new order for you.` };
    case 'confirmed':
      return { title: `Order #${number} confirmed`, body: `Your order with ${supplier} is confirmed.` };
    case 'collected':
      return { title: `Order #${number} in transit`, body: `Order #${number} has been collected and is on the way.` };
    case 'delivered':
      return { title: `Order #${number} delivered`, body: `Order #${number} was delivered successfully.` };
    case 'declined':
      return { title: `Order #${number} declined`, body: `${supplier} declined order #${number}.` };
    default:
      return { title: `Order #${number} cancelled`, body: `Order #${number} was cancelled.` };
  }
}

/**
 * Triggered by the client after a direct order status write. Notifies the
 * counterparty (farmer <-> business) so both sides stay in sync.
 */
router.post('/order-status', requireAuth, async (req: AuthedRequest, res) => {
  const parse = orderStatusSchema.safeParse(req.body);
  if (!parse.success) {
    res.status(400).json({ error: 'invalid body', issues: parse.error.flatten() });
    return;
  }
  const { orderId, status } = parse.data;

  const order = await getOrder(orderId);
  if (!order) {
    res.status(404).json({ error: 'order not found' });
    return;
  }

  const copy = orderCopy(status, order);
  const data = { orderId, status, type: 'order' };
  const businessId = order.businessId as string | undefined;
  const supplierId = order.supplierId as string | undefined;
  const role = req.role;

  const targets: string[] = [];
  if (role === 'farmer') {
    if (businessId) targets.push(businessId);
  } else if (role === 'business') {
    if (supplierId) targets.push(supplierId);
  } else if (supplierId) {
    // Admin action: keep both parties informed.
    targets.push(supplierId);
    if (businessId) targets.push(businessId);
  }

  res.json({ ok: true, orderId, status, notified: targets.length });
  for (const uid of targets) {
    notifyUserInBackground(uid, { ...copy, data, category: 'orders' });
  }
});

export default router;