import admin from 'firebase-admin';
import { getFirestore, Firestore } from 'firebase-admin/firestore';
import { Request, Response, NextFunction } from 'express';
import { loadServiceAccount } from './config';

export interface AuthedRequest extends Request {
  uid?: string;
  role?: string;
}

let _db: Firestore | null = null;

export function initAdmin(): void {
  if (admin.apps.length === 0) {
    admin.initializeApp({
      credential: admin.credential.cert(loadServiceAccount()),
    });
  }
}

export function firestore(): Firestore {
  if (!_db) _db = getFirestore();
  return _db;
}

const VALID_ROLES = new Set(['business', 'farmer', 'admin']);

export async function requireAuth(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) {
    res.status(401).json({ error: 'missing or invalid authorization header' });
    return;
  }
  const token = header.slice(7);
  let decoded: admin.auth.DecodedIdToken;
  try {
    decoded = await admin.auth().verifyIdToken(token);
  } catch (error) {
    const details = error instanceof Error ? error.message : String(error);
    console.error('Firebase ID token verification failed:', details);
    res.status(401).json({ error: 'invalid or expired id token' });
    return;
  }
  req.uid = decoded.uid;

  let role = (decoded as Record<string, unknown>).role as string | undefined;
  if (!role || !VALID_ROLES.has(role)) {
    const doc = await firestore().collection('users').doc(decoded.uid).get();
    role = (doc.exists ? (doc.data()?.role as string | undefined) : undefined) ?? '';
  }
  req.role = role;
  next();
}

export function requireRole(...roles: string[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    if (!req.role || !roles.includes(req.role)) {
      res.status(403).json({ error: 'forbidden: insufficient role' });
      return;
    }
    next();
  };
}
