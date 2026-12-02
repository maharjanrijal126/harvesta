import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole, AuthedRequest } from '../auth';
import { setUserVerification } from '../services/firestore';
import { notifyUserInBackground } from '../services/notification_service';

const router = Router();

const verifySchema = z.object({
  uid: z.string().min(1),
  status: z.enum(['pending', 'verified', 'rejected']),
});

router.post(
  '/verify',
  requireAuth,
  requireRole('admin'),
  async (req: AuthedRequest, res) => {
    const parse = verifySchema.safeParse(req.body);
    if (!parse.success) {
      res.status(400).json({ error: 'invalid body', issues: parse.error.flatten() });
      return;
    }
    const { uid, status } = parse.data;

    await setUserVerification(uid, status);
    res.json({ ok: true, uid, verificationStatus: status });
    notifyUserInBackground(uid, {
      title: status === 'verified'
        ? 'You are verified'
        : status === 'rejected'
          ? 'Verification update'
          : 'Verification pending',
      body: status === 'verified'
        ? 'Your farmer account has been verified. You can now trade on Harvesta.'
        : status === 'rejected'
          ? 'Your verification submission was reviewed. Please check your profile.'
          : 'Your farmer account needs another verification review.',
      data: { type: 'verification', status },
      category: 'verification',
    });
  },
);

export default router;
