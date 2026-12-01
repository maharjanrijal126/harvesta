# Plan: Add a Node.js backend alongside Firebase/Firestore (Harvesta)

## Context
Harvesta is a Flutter B2B produce app (Business / Farmer / Admin) already backed by **Firebase Auth + Cloud Firestore** (`lib/services/db.dart`, `lib/main.dart`, project `harvesta-87528`). `firebase.json` already references a `functions` codebase, but no backend code exists. The user wants a **standalone Node.js server** alongside Firestore to handle work that must not trust the client.

## Decisions (resolved with user)
- **Hosting model:** Standalone Node.js server (not Cloud Functions).
- **Responsibilities:** privileged writes & verification, payments & payouts (eSewa / Khalti / ConnectIPS), notifications (FCM push / email / SMS). Scheduled jobs are **out of scope**.
- **Auth:** Flutter sends the Firebase ID token; server verifies it with the Firebase **Admin SDK** and checks role.
- **Data access:** Server uses `firebase-admin` for all Firestore access. Client keeps **direct Firestore reads/streams** (hybrid) — `lib/services/db.dart` stays for reads.
- **Hosting:** **Cloud Run** in the same Google project; secrets via Secret Manager.

## Architecture
- Flutter (direct Firestore reads + privileged calls to API) → Node/Express API on Cloud Run → Firestore via Admin SDK; FCM/email/SMS for notifications; payment provider APIs + webhooks.
- Server is the only component that writes privileged data, processes payments, and sends notifications.

## Server stack
- Node.js + **TypeScript**, **Express**, `firebase-admin`, `cors`, `helmet`, `dotenv`, `zod` (request validation).
- `server/src/` layout: `index.ts` (bootstrap), `auth.ts` (ID-token middleware), `routes/` (verify, payouts, payments, notifications), `services/` (firestore, fcm, email, sms, payments), `config.ts`.
- Config via env: `PORT`, `FIREBASE_SERVICE_ACCOUNT` (JSON or path), `CORS_ORIGINS`, `PAYMENT_*` keys, `SMTP_*`/`SENDGRID_*`, `TWILIO_*`.
- Webhook routes (payment callbacks) are **unauthenticated but signature-verified** by the provider.

## API surface (all JSON; authed routes require `Authorization: Bearer <idToken>`)
- `POST /verify/submit` — farmer/business submits verification docs; writes `users/{uid}.verificationStatus='pending'`.
- `POST /admin/verify {uid, status}` — admin-only approve/reject (privileged write).
- `POST /payouts/request {farmerId, amount}` — validates balance, creates `payout_requests`, triggers disbursement.
- `POST /payments/initiate {orderId, provider}` — creates provider session, returns redirect/QR.
- `POST /payments/webhook/:provider` — verifies signature, marks order paid, writes `orders/{id}`.
- `POST /notifications/send {uid, title, body}` — internal/triggered FCM + optional email/SMS.
- `GET /health` — liveness.

## Flutter changes
- Add deps: `http` (or `dio`), `firebase_messaging` (device token for push).
- New `lib/services/api_client.dart`: stores base URL (dev `http://10.0.2.2:8080` for Android emulator / prod Cloud Run URL), fetches `FirebaseAuth.instance.currentUser.getIdToken()`, attaches bearer header, handles error mapping.
- New `lib/services/push_tokens.dart`: on login, get FCM token and register with server (new `POST /devices/register` or extend notifications).
- Route privileged actions (verification submit, admin verify, payout request, payment initiate) through `ApiClient` instead of direct Firestore writes. Keep `Db` streams for reads.
- Add a base-URL config constant (dev vs release).

## Data flow (examples)
- Payout: Flutter → `POST /payouts/request` (token) → server verifies role=farmer, checks balance in Firestore, writes `payout_requests`, calls provider → returns status; Flutter observes `payout_requests` via existing stream.
- Payment: Flutter → `POST /payments/initiate` → provider redirect → provider hits `/payments/webhook/:provider` → server updates `orders/{id}.status='paid'` → Flutter order stream updates live.
- Notification: order status change (server or function) → `/notifications/send` → FCM to device token; email/SMS fallback.

## Failure modes
- Invalid/expired ID token → 401; client re-auths and retries.
- Role mismatch (non-admin calling admin route) → 403.
- Payment webhook replay/forgery → verify provider signature + idempotency key on `orderId`.
- Provider outage → return 503, keep order `pending`; webhook retries reconcile.
- Cloud Run cold start → client timeout + retry; `/health` warmup optional.
- Secrets missing → server fails fast at boot with clear log.

## Rollout / migration
- No DB migration: Firestore stays the source of truth; server added incrementally.
- Deploy server to Cloud Run (build from `server/`, set env/secret mounts, allow unauthenticated + ID-token check in code).
- Land Flutter `ApiClient` + one route (e.g. payout request) first, verify end-to-end, then add payments and notifications.
- Feature-flag new server-backed flows until verified.

## Validation
- Server: `tsc` build + unit tests for auth middleware and webhook signature verification; `curl` with a real ID token against dev server.
- End-to-end on emulator: submit verification → admin approve; request payout → row appears; initiate test payment (provider sandbox) → webhook marks order paid; trigger notification → device receives push.
- `flutter analyze` clean; manual smoke of unchanged direct-read screens.

## Open prerequisites (need from user before/while implementing)
- Payment provider choice + **sandbox credentials** (eSewa / Khalti / ConnectIPS).
- Email/SMS provider + credentials (e.g. SendGrid, Twilio) — or defer notifications channel.
- Service account JSON for `harvesta-87528` (kept out of git; Secret Manager in prod).
- Confirmation of TypeScript (recommended) vs plain JS for the server.

## Note
This plan only defines the approach. Implementation requires file creation and mutating commands — switch to an implementation-capable agent to execute it.