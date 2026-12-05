import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole, AuthedRequest } from '../auth';
import {
  createPayoutRequest,
  getFarmerPayoutSummary,
  listAllPayoutRequests,
  PayoutConflict,
  updatePayoutStatus,
} from '../services/firestore';
import {
  notifyAdminsInBackground,
  notifyUserInBackground,
} from '../services/notification_service';

const router = Router();

const requestSchema = z.object({
  farmerId: z.string().min(1).optional(),
  amount: z.number().positive('amount must be positive'),
});

const statusSchema = z.object({
  payoutRequestId: z.string().min(1),
  status: z.enum(['approved', 'paid', 'rejected']),
});

router.get(
  '/mine',
  requireAuth,
  requireRole('farmer'),
  async (req: AuthedRequest, res) => {
    const uid = req.uid;
    if (!uid) {
      res.status(401).json({ error: 'unauthenticated' });
      return;
    }
    try {
      const summary = await getFarmerPayoutSummary(uid);
      res.json({ ok: true, ...summary });
    } catch (error) {
      console.error('Could not load farmer payout summary:', error);
      res.status(500).json({ error: 'could not load farmer payout summary' });
    }
  },
);

router.get(
  '/admin',
  requireAuth,
  requireRole('admin'),
  async (_req: AuthedRequest, res) => {
    try {
      const payouts = await listAllPayoutRequests();
      res.json({ ok: true, payouts });
    } catch (error) {
      console.error('Could not load payout requests:', error);
      res.status(500).json({ error: 'could not load payout requests' });
    }
  },
);

router.post(
  '/status',
  requireAuth,
  requireRole('admin'),
  async (req: AuthedRequest, res) => {
    const parse = statusSchema.safeParse(req.body);
    if (!parse.success) {
      res.status(400).json({ error: 'invalid body', issues: parse.error.flatten() });
      return;
    }
    const { payoutRequestId, status } = parse.data;
    try {
      const updated = await updatePayoutStatus(payoutRequestId, status);
      res.json({ ok: true, payoutRequestId, ...updated });
      if (updated.farmerId) {
        const title =
          status === 'paid'
            ? 'Payout sent'
            : status === 'approved'
              ? 'Payout approved'
              : 'Payout request rejected';
        const body =
          status === 'paid'
            ? `Your payout of NPR ${updated.amount.toFixed(2)} has been marked as paid.`
            : status === 'approved'
              ? `Your payout request of NPR ${updated.amount.toFixed(2)} was approved.`
              : `Your payout request of NPR ${updated.amount.toFixed(2)} was rejected. The balance has been returned.`;
        notifyUserInBackground(updated.farmerId, {
          title,
          body,
          data: { type: 'payout', payoutRequestId, status },
          category: 'payout',
        });
      }
    } catch (error) {
      if (error instanceof PayoutConflict) {
        res.status(error.message === 'payout request not found' ? 404 : 409).json({
          error: error.message,
        });
        return;
      }
      console.error('Could not update payout status:', error);
      res.status(500).json({ error: 'could not update payout status' });
    }
  },
);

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
