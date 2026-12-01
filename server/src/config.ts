import dotenv from 'dotenv';
import path from 'node:path';
dotenv.config();

function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing required env: ${name}`);
  return v;
}

export const config = {
  port: Number(process.env.PORT ?? 8080),
  corsOrigins: (process.env.CORS_ORIGINS ?? 'http://localhost:*')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  firebaseServiceAccountJson: process.env.FIREBASE_SERVICE_ACCOUNT ?? '',
  firebaseServiceAccountPath: process.env.FIREBASE_SERVICE_ACCOUNT_PATH ?? '',
  esewaSecretKey: process.env.ESEWA_SECRET_KEY ?? '',
  khaltiSecretKey: process.env.KHALTI_SECRET_KEY ?? '',
  connectipsSecretKey: process.env.CONNECTIPS_SECRET_KEY ?? '',
  sendgridApiKey: process.env.SENDGRID_API_KEY ?? '',
  sendgridFromEmail: process.env.SENDGRID_FROM_EMAIL ?? '',
  twilioAccountSid: process.env.TWILIO_ACCOUNT_SID ?? '',
  twilioAuthToken: process.env.TWILIO_AUTH_TOKEN ?? '',
  twilioFromNumber: process.env.TWILIO_FROM_NUMBER ?? '',
  fcmProjectId: process.env.FCM_PROJECT_ID ?? '',
};

export function loadServiceAccount(): object {
  if (config.firebaseServiceAccountJson) {
    return JSON.parse(config.firebaseServiceAccountJson);
  }
  if (config.firebaseServiceAccountPath) {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const serviceAccountPath = path.resolve(
      __dirname,
      '..',
      config.firebaseServiceAccountPath,
    );
    return require(serviceAccountPath);
  }
  throw new Error(
    'Set FIREBASE_SERVICE_ACCOUNT (JSON) or FIREBASE_SERVICE_ACCOUNT_PATH before starting the server',
  );
}
