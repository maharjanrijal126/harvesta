import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, AuthedRequest } from '../auth';
import { createPayoutRequest, PayoutConflict } from '../services/firestore';
import { notifyAdminsInBackground } from '../services/notification_service';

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
  if (farmerId && farmerId !== uid) {
    res.status(403).json({ error: 'cannot request payout for another farmer' });
    return;
  }
  try {
    const payoutRequestId = await createPayoutRequest(uid, amount);
    res.json({ ok: true, payoutRequestId, amount, status: 'requested' });
    notifyAdminsInBackground({
      title: 'New payout request',
      body: `A farmer requested a payout of NPR ${amount.toFixed(2)}.`,
      data: { type: 'payout', payoutRequestId, farmerId: uid },
      category: 'admin',
    });
  } catch (error) {
    if (error instanceof PayoutConflict) {
      res.status(409).json({ error: error.message });
      return;
    }
    console.error('Could not create payout request:', error);
    res.status(500).json({ error: 'could not create payout request' });
  }
});

export default router;
