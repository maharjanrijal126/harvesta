import dotenv from 'dotenv';
import path from 'node:path';
import fs from 'node:fs';

const serverDirectory = path.resolve(__dirname, '..');

dotenv.config({ path: path.join(serverDirectory, '.env') });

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
    try {
      return JSON.parse(config.firebaseServiceAccountJson);
    } catch (error) {
      throw new Error(
        `FIREBASE_SERVICE_ACCOUNT contains invalid JSON: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  if (config.firebaseServiceAccountPath) {
    const serviceAccountPath = path.isAbsolute(config.firebaseServiceAccountPath)
      ? config.firebaseServiceAccountPath
      : path.resolve(serverDirectory, config.firebaseServiceAccountPath);
    if (!fs.existsSync(serviceAccountPath)) {
      throw new Error(`Firebase service account file not found: ${serviceAccountPath}`);
    }
    try {
      return JSON.parse(fs.readFileSync(serviceAccountPath, 'utf8'));
    } catch (error) {
      throw new Error(
        `Failed to read Firebase service account file ${serviceAccountPath}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  throw new Error(
    'Set FIREBASE_SERVICE_ACCOUNT (JSON) or FIREBASE_SERVICE_ACCOUNT_PATH before starting the server',
  );
}
