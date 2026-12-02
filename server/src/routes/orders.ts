import admin from 'firebase-admin';
import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole, AuthedRequest } from '../auth';
import { db } from '../services/firestore';
import { notifyUserInBackground } from '../services/notification_service';

const router = Router();

const placeOrderSchema = z.object({
  number: z.string().min(1).max(40),
  supplierId: z.string().min(1),
  items: z.array(
    z.object({
      productId: z.string().min(1),
      qtyKg: z.number().finite().positive(),
    }),
  ).min(1).max(50),
  deliveryDate: z.string().datetime(),
  window: z.string().min(1),
  address: z.string().min(1),
  payment: z.enum(['Cash on delivery', 'eSewa']),
  recurring: z.boolean().default(false),
});

class OrderConflict extends Error {}
const minimumOrderKg = 20;

router.post(
  '/place',
  requireAuth,
  requireRole('business'),
  async (req: AuthedRequest, res) => {
    const parsed = placeOrderSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'invalid order', issues: parsed.error.flatten() });
      return;
    }

    const businessId = req.uid;
    if (!businessId) {
      res.status(401).json({ error: 'unauthenticated' });
      return;
    }

    const input = parsed.data;
    if (new Set(input.items.map((item) => item.productId)).size !== input.items.length) {
      res.status(400).json({ error: 'duplicate product in order' });
      return;
    }

    const orderRef = db.collection('orders').doc();
    try {
      const placed = await db.runTransaction(async (transaction) => {
        const businessRef = db.collection('users').doc(businessId);
        const farmerRef = db.collection('users').doc(input.supplierId);
        const productRefs = input.items.map((item) =>
          db.collection('harvests').doc(item.productId),
        );
        const businessDoc = await transaction.get(businessRef);
        const productDocs = await Promise.all(
          productRefs.map((productRef) => transaction.get(productRef)),
        );
        const farmerDoc = await transaction.get(farmerRef);

        if (!businessDoc.exists || businessDoc.data()?.role !== 'business') {
          throw new OrderConflict('business account not found');
        }
        const farmer = farmerDoc.data();
        if (
          !farmerDoc.exists ||
          farmer?.role !== 'farmer' ||
          farmer?.verificationStatus !== 'verified'
        ) {
          throw new OrderConflict('supplier is not a verified farmer');
        }

        const items = input.items.map((requested, index) => {
          const doc = productDocs[index];
          const product = doc.data();
          if (!doc.exists || !product) {
            throw new OrderConflict('one or more products are no longer available');
          }
          const available = Number(product.qtyKg);
          const price = Number(product.price);
          const minimum = minimumOrderKg;
          if (
            product.status !== 'published' ||
            product.supplierId !== input.supplierId ||
            !Number.isFinite(available) ||
            !Number.isFinite(price) ||
            price <= 0 ||
            requested.qtyKg < minimum ||
            requested.qtyKg > available
          ) {
            throw new OrderConflict(
              `${String(product.name ?? 'Product')} must be ordered between ${minimum} kg and ${available} kg`,
            );
          }
          return {
            productId: doc.id,
            name: String(product.name ?? ''),
            grade: String(product.grade ?? 'A'),
            price,
            qtyKg: requested.qtyKg,
          };
        });

        const subtotal = items.reduce((sum, item) => sum + item.price * item.qtyKg, 0);
        const fees = 370;
        const business = businessDoc.data() ?? {};
        const supplierName = String(farmer?.farmName || farmer?.name || 'Farmer');
        const businessName = String(
          business.businessName || business.name || 'Business buyer',
        );
        const order = {
          number: input.number,
          businessId,
          businessName,
          supplierId: input.supplierId,
          supplierName,
          items,
          subtotal,
          fees,
          total: subtotal + fees,
          deliveryDate: admin.firestore.Timestamp.fromDate(
            new Date(input.deliveryDate),
          ),
          window: input.window,
          address: input.address,
          payment: input.payment,
          paymentStatus: input.payment === 'eSewa' ? 'unpaid' : 'due',
          status: 'pending',
          recurring: input.recurring,
          createdAt: admin.firestore.FieldValue.serverTimestamp(),
        };

        transaction.set(orderRef, order);
        for (let index = 0; index < items.length; index += 1) {
          const remaining =
            Number(productDocs[index].data()?.qtyKg) - items[index].qtyKg;
          transaction.update(productRefs[index], {
            qtyKg: Math.max(0, remaining),
            updatedAt: admin.firestore.FieldValue.serverTimestamp(),
          });
        }
        return { order };
      });

      res.status(201).json({
        ok: true,
        orderId: orderRef.id,
        subtotal: placed.order.subtotal,
        fees: placed.order.fees,
        total: placed.order.total,
        supplierName: placed.order.supplierName,
        items: placed.order.items,
      });
      notifyUserInBackground(input.supplierId, {
        title: `New order #${input.number}`,
        body: `${placed.order.businessName} placed a new order for your produce.`,
        data: { orderId: orderRef.id, status: 'pending', type: 'order' },
        category: 'orders',
      });
    } catch (error) {
      if (error instanceof OrderConflict) {
        res.status(409).json({ error: error.message });
        return;
      }
      console.error('Could not place order:', error);
      res.status(500).json({ error: 'could not place order' });
    }
  },
);

const statusSchema = z.object({
  orderId: z.string().min(1),
  status: z.enum(['confirmed', 'declined', 'cancelled', 'collected', 'delivered']),
});

router.post(
  '/status',
  requireAuth,
  requireRole('business', 'farmer', 'admin'),
  async (req: AuthedRequest, res) => {
    const parsed = statusSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'invalid order status', issues: parsed.error.flatten() });
      return;
    }

    const { orderId, status } = parsed.data;
    const orderRef = db.collection('orders').doc(orderId);
    try {
      const changed = await db.runTransaction(async (transaction) => {
        const orderDoc = await transaction.get(orderRef);
        if (!orderDoc.exists) throw new OrderConflict('order not found');
        const order = orderDoc.data() ?? {};
        const current = String(order.status ?? 'pending');
        const role = req.role;

        if (
          (role === 'business' && order.businessId !== req.uid) ||
          (role === 'farmer' && order.supplierId !== req.uid)
        ) {
          throw new OrderConflict('not your order');
        }

        const validTransition =
          (current === 'pending' &&
            ((status === 'confirmed' && (role === 'farmer' || role === 'admin')) ||
              (status === 'declined' && role === 'farmer') ||
              (status === 'cancelled' &&
                (role === 'business' || role === 'admin')))) ||
          (current === 'confirmed' &&
            status === 'collected' &&
            (role === 'farmer' || role === 'admin')) ||
          (current === 'collected' &&
            status === 'delivered' &&
            (role === 'farmer' || role === 'admin'));
        if (!validTransition) {
          throw new OrderConflict(`cannot change order from ${current} to ${status}`);
        }

        const restoresStock = status === 'declined' || status === 'cancelled';
        const items = Array.isArray(order.items)
          ? (order.items as Array<Record<string, unknown>>)
          : [];
        const productRefs = restoresStock
          ? items.map((item) =>
              db.collection('harvests').doc(String(item.productId ?? '')),
            )
          : [];
        const productDocs = await Promise.all(
          productRefs.map((productRef) => transaction.get(productRef)),
        );

        transaction.update(orderRef, {
          status,
          updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        });
        if (restoresStock) {
          for (let index = 0; index < items.length; index += 1) {
            const productDoc = productDocs[index];
            if (!productDoc.exists) continue;
            const currentQty = Number(productDoc.data()?.qtyKg ?? 0);
            const orderedQty = Number(items[index].qtyKg ?? 0);
            transaction.update(productRefs[index], {
              qtyKg: currentQty + orderedQty,
              updatedAt: admin.firestore.FieldValue.serverTimestamp(),
            });
          }
        }

        return {
          order,
          businessId: String(order.businessId ?? ''),
          supplierId: String(order.supplierId ?? ''),
        };
      });

      const recipient =
        status === 'cancelled' ? changed.supplierId : changed.businessId;
      if (recipient) {
        const number = String(changed.order.number ?? orderId);
        const copy =
          status === 'confirmed'
            ? {
                title: `Order #${number} accepted`,
                body: `${String(changed.order.supplierName ?? 'The farmer')} accepted your order.`,
              }
            : status === 'declined'
              ? {
                  title: `Order #${number} declined`,
                  body: `${String(changed.order.supplierName ?? 'The farmer')} declined your order.`,
                }
              : status === 'cancelled'
                ? {
                    title: `Order #${number} cancelled`,
                    body: `${String(changed.order.businessName ?? 'The buyer')} cancelled the order.`,
                  }
                : {
                    title: `Order #${number} updated`,
                    body: `Your order is now ${status}.`,
                  };
        notifyUserInBackground(recipient, {
          ...copy,
          data: { orderId, status, type: 'order' },
          category: 'orders',
        });
      }

      res.json({ ok: true, orderId, status });
    } catch (error) {
      if (error instanceof OrderConflict) {
        res.status(error.message === 'order not found' ? 404 : 409).json({
          error: error.message,
        });
        return;
      }
      console.error('Could not update order status:', error);
      res.status(500).json({ error: 'could not update order status' });
    }
  },
);

router.post(
  '/mark-paid',
  requireAuth,
  requireRole('business'),
  async (req: AuthedRequest, res) => {
    const parsed = z.object({ orderId: z.string().min(1) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'orderId required' });
      return;
    }

    const orderRef = db.collection('orders').doc(parsed.data.orderId);
    try {
      const order = await db.runTransaction(async (transaction) => {
        const orderDoc = await transaction.get(orderRef);
        if (!orderDoc.exists) throw new OrderConflict('order not found');
        const data = orderDoc.data() ?? {};
        if (data.businessId !== req.uid) throw new OrderConflict('not your order');
        if (data.status !== 'confirmed') {
          throw new OrderConflict('farmer must accept the order before payment');
        }
        if (data.payment === 'eSewa') {
          throw new OrderConflict('use eSewa to complete this payment');
        }
        if (data.paymentStatus === 'paid') {
          throw new OrderConflict('order is already paid');
        }
        transaction.update(orderRef, {
          paymentStatus: 'paid',
          updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        });
        return data;
      });

      const supplierId = String(order.supplierId ?? '');
      if (supplierId) {
        notifyUserInBackground(supplierId, {
          title: `Payment confirmed for order #${String(order.number ?? parsed.data.orderId)}`,
          body: `${String(order.businessName ?? 'The buyer')} marked the order as paid.`,
          data: { orderId: parsed.data.orderId, status: 'paid', type: 'order' },
          category: 'orders',
        });
      }
      res.json({ ok: true, orderId: parsed.data.orderId, paymentStatus: 'paid' });
    } catch (error) {
      if (error instanceof OrderConflict) {
        res.status(error.message === 'order not found' ? 404 : 409).json({
          error: error.message,
        });
        return;
      }
      console.error('Could not mark order as paid:', error);
      res.status(500).json({ error: 'could not mark order as paid' });
    }
  },
);

export default router;
