import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, AuthedRequest } from '../auth';
import { setUserVerification } from '../services/firestore';
import { notifyAdminsInBackground } from '../services/notification_service';

const router = Router();

const submitSchema = z.object({
  documents: z.array(z.string().min(1)).optional().default([]),
});

router.post('/submit', requireAuth, async (req: AuthedRequest, res) => {
  const parse = submitSchema.safeParse(req.body);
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
  if (role !== 'farmer' && role !== 'business') {
    res.status(403).json({ error: 'only farmers and businesses can submit for verification' });
    return;
  }

    await setUserVerification(uid, 'pending');
    res.json({ ok: true, verificationStatus: 'pending' });
    notifyAdminsInBackground({
      title: 'New verification submission',
      body: 'A user has submitted documents and is awaiting review.',
      data: { type: 'verification', uid },
      category: 'admin',
    });
});

export default router;
