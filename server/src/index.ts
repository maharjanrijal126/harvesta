import express, { Application, NextFunction, Request, Response } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import dotenv from 'dotenv';
import { config } from './config';
import { initAdmin } from './auth';

dotenv.config();

const app: Application = express();

function isAllowedOrigin(origin: string): boolean {
  return config.corsOrigins.some((allowedOrigin) => {
    const pattern = allowedOrigin
      .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
      .replace(/\*/g, '.*');
    return new RegExp(`^${pattern}$`).test(origin);
  });
}

app.use(helmet());
app.use(
  cors({
    // Treat '*' in CORS_ORIGINS as a wildcard so the documented local
    // setting (for example http://localhost:*) accepts Flutter web ports.
    origin: (origin, callback) => {
      if (!origin || isAllowedOrigin(origin)) callback(null, true);
      else callback(new Error(`Origin not allowed by CORS: ${origin}`));
    },
    credentials: true,
  }),
);
app.use(express.json({ limit: '1mb' }));

app.get('/health', (req: Request, res: Response) => {
  res.json({ ok: true, service: 'harvesta-api', time: new Date().toISOString() });
});

async function startServer(): Promise<void> {
  try {
    // Route modules import firestore.ts, which creates a Firestore client as
    // soon as it loads. Initialize Firebase before loading those modules.
    initAdmin();
    console.log('Firebase Admin SDK initialized');

    const [healthRouter, verifyRouter, adminVerifyRouter, payoutsRouter, paymentsRouter, notificationsRouter, devicesRouter] =
      await Promise.all([
        import('./routes/health'),
        import('./routes/verify'),
        import('./routes/admin_verify'),
        import('./routes/payouts'),
        import('./routes/payments'),
        import('./routes/notifications'),
        import('./routes/devices'),
      ]).then((modules) => modules.map((module) => module.default));

    app.use('/verify', verifyRouter);
    app.use('/admin', adminVerifyRouter);
    app.use('/payouts', payoutsRouter);
    app.use('/payments', paymentsRouter);
    app.use('/notifications', notificationsRouter);
    app.use('/devices', devicesRouter);
    app.use(healthRouter);

    app.use((_req: Request, res: Response) => {
      res.status(404).json({ error: 'not found' });
    });

    app.use(
      (err: Error, _req: Request, res: Response, _next: NextFunction): void => {
        console.error(err);
        res.status(500).json({ error: 'internal server error' });
      },
    );

    app.listen(config.port, () => {
      console.log(`Harvesta API listening on port ${config.port}`);
    });
  } catch (e) {
    console.error('Failed to start Harvesta API:', e);
    process.exitCode = 1;
  }
}

void startServer();
