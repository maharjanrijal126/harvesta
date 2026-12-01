import { Router } from 'express';
import { z } from 'zod';
import admin from 'firebase-admin';
import { requireAuth, AuthedRequest } from '../auth';
import { firestore } from '../auth';

const router = Router();
const db = firestore();

const registerSchema = z.object({
  token: z.string().min(1),
  platform: z.enum(['android', 'ios', 'web']).optional(),
});

router.post('/register', requireAuth, async (req: AuthedRequest, res) => {
  const parse = registerSchema.safeParse(req.body);
  if (!parse.success) {
    res.status(400).json({ error: 'invalid body', issues: parse.error.flatten() });
    return;
  }
  const uid = req.uid;
  if (!uid) {
    res.status(401).json({ error: 'unauthenticated' });
    return;
  }
  const { token, platform } = parse.data;

  // Persist the FCM token per user so the server can target their devices.
  // Tokens are stored in an array to support multiple devices per account.
  const ref = db.collection('devices').doc(uid);
  await ref.set(
    {
      tokens: admin.firestore.FieldValue.arrayUnion(token),
      platform: platform ?? 'android',
      updatedAt: new Date(),
    },
    { merge: true },
  );

  res.json({ ok: true, uid, status: 'registered' });
});

export default router;