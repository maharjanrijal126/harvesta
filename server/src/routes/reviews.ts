import admin from 'firebase-admin';
import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole, AuthedRequest } from '../auth';
import { db } from '../services/firestore';

const router = Router();
const reviewCollection = 'farmer_reviews';

class ReviewConflict extends Error {}

const submitReviewSchema = z.object({
  orderId: z.string().min(1),
  rating: z.number().int().min(1).max(5),
  comment: z.string().max(1000).optional().default(''),
});

router.post(
  '/',
  requireAuth,
  requireRole('business'),
  async (req: AuthedRequest, res) => {
    const parsed = submitReviewSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'invalid review', issues: parsed.error.flatten() });
      return;
    }

    const businessId = req.uid;
    if (!businessId) {
      res.status(401).json({ error: 'unauthenticated' });
      return;
    }

    const { orderId, rating } = parsed.data;
    const comment = parsed.data.comment.trim();
    const orderRef = db.collection('orders').doc(orderId);
    const reviewRef = db.collection(reviewCollection).doc(orderId);

    try {
      const result = await db.runTransaction(async (transaction) => {
        const orderDoc = await transaction.get(orderRef);
        const reviewDoc = await transaction.get(reviewRef);
        if (!orderDoc.exists) throw new ReviewConflict('order not found');
        if (reviewDoc.exists || orderDoc.data()?.reviewRating != null) {
          throw new ReviewConflict('this order has already been reviewed');
        }

        const order = orderDoc.data() ?? {};
        if (order.businessId !== businessId) {
          throw new ReviewConflict('not your order');
        }
        if (order.status !== 'delivered') {
          throw new ReviewConflict('reviews are available after delivery');
        }

        const farmerId = String(order.supplierId ?? '');
        if (!farmerId) throw new ReviewConflict('supplier not found');
        const farmerRef = db.collection('users').doc(farmerId);
        const farmerDoc = await transaction.get(farmerRef);
        const farmer = farmerDoc.data();
        if (!farmerDoc.exists || farmer?.role !== 'farmer') {
          throw new ReviewConflict('farmer profile not found');
        }

        const previousCount = Math.max(0, Number(farmer.ratingCount) || 0);
        const previousSum =
          Number.isFinite(Number(farmer.ratingSum)) && farmer.ratingSum != null
            ? Number(farmer.ratingSum)
            : (Number(farmer.ratingAverage) || 0) * previousCount;
        const ratingSum = previousSum + rating;
        const ratingCount = previousCount + 1;
        const ratingAverage = ratingSum / ratingCount;
        const now = admin.firestore.FieldValue.serverTimestamp();

        transaction.create(reviewRef, {
          orderId,
          farmerId,
          businessId,
          businessName: String(order.businessName || 'Business'),
          rating,
          comment,
          createdAt: now,
        });
        transaction.update(orderRef, {
          reviewRating: rating,
          reviewComment: comment,
          reviewSubmittedAt: now,
        });
        transaction.update(farmerRef, {
          ratingSum,
          ratingCount,
          ratingAverage,
          updatedAt: now,
        });

        return { farmerId, ratingAverage, ratingCount };
      });

      res.status(201).json({ ok: true, orderId, ...result });
    } catch (error) {
      if (error instanceof ReviewConflict) {
        res.status(error.message === 'order not found' ? 404 : 409).json({
          error: error.message,
        });
        return;
      }
      console.error('Could not submit farmer review:', error);
      res.status(500).json({ error: 'could not submit farmer review' });
    }
  },
);

router.get(
  '/farmer/:farmerId',
  requireAuth,
  async (req: AuthedRequest, res) => {
    const farmerId = req.params.farmerId;
    try {
      const farmerDoc = await db.collection('users').doc(farmerId).get();
      if (!farmerDoc.exists || farmerDoc.data()?.role !== 'farmer') {
        res.status(404).json({ error: 'farmer not found' });
        return;
      }

      const snapshot = await db
        .collection(reviewCollection)
        .where('farmerId', '==', farmerId)
        .limit(100)
        .get();
      const reviews = snapshot.docs
        .map((doc) => {
          const review = doc.data();
          const createdAt = review.createdAt instanceof admin.firestore.Timestamp
            ? review.createdAt.toDate()
            : new Date(0);
          return {
            id: doc.id,
            businessName: String(review.businessName ?? 'Business'),
            rating: Number(review.rating ?? 0),
            comment: String(review.comment ?? ''),
            createdAt: createdAt.toISOString(),
            createdAtMs: createdAt.getTime(),
          };
        })
        .sort((a, b) => b.createdAtMs - a.createdAtMs)
        .map(({ createdAtMs: _createdAtMs, ...review }) => review);

      const farmer = farmerDoc.data() ?? {};
      res.json({
        farmerId,
        ratingAverage: Number(farmer.ratingAverage ?? 0),
        ratingCount: Number(farmer.ratingCount ?? 0),
        reviews,
      });
    } catch (error) {
      console.error('Could not load farmer reviews:', error);
      res.status(500).json({ error: 'could not load farmer reviews' });
    }
  },
);

export default router;
