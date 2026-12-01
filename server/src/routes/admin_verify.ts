import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole, AuthedRequest } from '../auth';
import { setUserVerification } from '../services/firestore';
import { notifyUser } from '../services/notification_service';

const router = Router();

const verifySchema = z.object({
  uid: z.string().min(1),
  status: z.enum(['verified', 'rejected']),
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
    await notifyUser(uid, {
      title: status == 'verified' ? 'You are verified' : 'Verification update',
      body: status == 'verified'
        ? 'Your farmer account has been verified. You can now trade on Harvesta.'
        : 'Your verification submission was reviewed. Please check your profile.',
      data: { type: 'verification', status },
      category: 'verification',
    });
    res.json({ ok: true, uid, verificationStatus: status });
  },
);

export default router;
