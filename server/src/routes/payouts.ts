import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, AuthedRequest } from '../auth';
import { createPayoutRequest } from '../services/firestore';
import { notifyAdmins } from '../services/notification_service';

const router = Router();

const requestSchema = z.object({
  farmerId: z.string().min(1).optional(),
  amount: z.number().positive('amount must be positive'),
});

router.post('/request', requireAuth, async (req: AuthedRequest, res) => {
  const parse = requestSchema.safeParse(req.body);
  if (!parse.success) {
    res.status(400).json({ error: 'invalid body', issues: parse.error.flatten() });
    return;
  }
  const uid = req.uid;
  if (!uid) {
    res.status(401).json({ error: 'unauthenticated' });
    return;
  }
  const role = req.role;
  if (role !== 'farmer') {
    res.status(403).json({ error: 'only farmers can request payouts' });
    return;
  }

  const { farmerId, amount } = parse.data;
  const payoutRequestId = await createPayoutRequest(farmerId ?? uid, amount);
  await notifyAdmins({
    title: 'New payout request',
    body: `A farmer requested a payout of NPR ${amount.toFixed(2)}.`,
    data: { type: 'payout', payoutRequestId, farmerId: farmerId ?? uid },
    category: 'admin',
  });

  res.json({ ok: true, payoutRequestId, amount, status: 'requested' });
});

export default router;
