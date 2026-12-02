# Harvesta application flow and backend connection

This document describes how the Flutter app, Firebase, the Harvesta Node API,
and Firebase Cloud Messaging work together. The main mobile entry point is
`lib/main.dart`; business checkout is in `lib/screens/business/order_pages.dart`,
and API requests are centralized in `lib/services/api_client.dart`.

## Components and responsibilities

| Component | Responsibility |
| --- | --- |
| Flutter app | Screens, form validation, Firebase sign-in, live Firestore streams, and API requests |
| Firebase Authentication | Signs users in and issues the ID token attached to API requests |
| Cloud Firestore client SDK | Live reads for profiles, harvests, orders, and in-app notification history |
| Node API (`server/src`) | Authenticates ID tokens, checks user roles, performs trusted transactions, and coordinates payment and notifications |
| Firebase Admin SDK | Lets the Node API verify Firebase tokens and perform privileged Firestore/FCM operations |
| Firebase Cloud Messaging | Delivers device push notifications; Flutter displays foreground messages and opens the notifications screen when tapped |

Flutter API calls go through `ApiClient`. It attaches the current Firebase ID
token as a Bearer token and uses the base URL in `lib/core/api_config.dart`.
The server's `requireAuth` middleware verifies the token; `requireRole`
restricts actions such as order creation to the correct user role. The API's
Firebase Admin service-account key is a server secret and must never be placed
in the Flutter app, committed to Git, or shared in chat.

Not every operation uses HTTP. `Db` in `lib/services/db.dart` supplies live
Firestore streams for data that the signed-in user is allowed to read. The
Node API is used for operations that need trusted validation or an atomic
transaction, including placing orders, changing order status, payment status,
payout requests, and business reviews.

## End-to-end user flow

### 1. Registration, login, and farmer verification

1. A business or farmer creates a Firebase Authentication account. The app
   creates a matching profile in `users/{uid}` with the user's role and details.
2. A new farmer's `verificationStatus` is `pending`. The business catalogue
   only offers published produce from verified farmers.
3. Admins review farmers in the Admin dashboard and mark them verified or
   rejected. Verification status is written to the farmer's profile. The app
   attempts to send a verification notification through the API.
4. A verified farmer can publish harvest batches in the `harvests` collection.
   The business catalogue listens to published batches and hides stock below
   the 20 kg minimum order.

### 2. Business checkout and farmer decision

1. A business selects produce from one supplier per cart. Multiple produce
   items from that supplier can be ordered together; each line must meet the
   20 kg minimum and the available stock.
2. At checkout, the business chooses Cash or eSewa as the later payment method.
   Checkout does not collect payment.
3. The app calls `POST /orders/place` with the Firebase ID token. The API
   verifies the business role, checks the farmer is verified, checks every
   product and quantity, and uses one Firestore transaction to create a
   `pending` order and reserve/decrement stock.
4. After the transaction succeeds, the API responds to the app and queues a
   notification to the farmer. The business sees the order confirmation and
   waits for the supplier's response.
5. The farmer accepts or rejects from the Farmer Orders screen using
   `POST /orders/status`. Acceptance changes the order to `confirmed` and
   notifies the business. Rejection changes it to `declined`, restores the
   reserved stock, and notifies the business. Cancelling a pending order also
   restores stock.

### 3. Payment, delivery, earnings, and payout

1. After an order is confirmed, the business can pay from the active order.
   Cash payment is recorded through `POST /orders/mark-paid`.
2. For eSewa, the app calls `POST /payments/initiate`. The API only allows this
   for the owning business and a confirmed order selected for eSewa. It creates
   a payment booking and returns the eSewa deeplink.
3. The app opens the eSewa payment sheet. The API verifies payment status
   through `POST /payments/status` and/or the signed eSewa callback before
   setting `paymentStatus` to `paid`. A successful payment queues notifications
   for the business and farmer.
4. The farmer advances delivery through `confirmed` → `collected` → `delivered`
   using `POST /orders/status`. Order changes appear in the live Firestore order
   streams.
5. The farmer's eligible earnings are based on orders that are both delivered
   and paid. A farmer requests a payout through `POST /payouts/request`; the
   API checks the available balance and notifies admins for review.

### 4. Business reviews and farmer ratings

1. A business can review an order only after its status is `delivered`.
2. A review has one required rating from 1 to 5 stars and an optional comment
   of up to 1,000 characters. The API accepts it through `POST /reviews`.
3. The API verifies that the signed-in business owns the delivered order and
   prevents a second review for that order. In one Firestore transaction it
   saves the review, marks the order reviewed, and updates the farmer's
   aggregate `ratingAverage` and `ratingCount`.
4. Business supplier cards, the catalogue supplier view, checkout, and the
   supplier profile display the aggregate rating before payment. The supplier
   profile and the farmer's own profile load written reviews through
   `GET /reviews/farmer/:farmerId`.

## API route summary

All authenticated API requests include
`Authorization: Bearer <Firebase ID token>`. The server mounts route modules
from `server/src/index.ts`.

| Method and path | Caller | Purpose |
| --- | --- | --- |
| `GET /health` | Browser or app | Confirms that the API process is listening |
| `POST /verify/submit` | Farmer | Submits verification and queues an admin notification |
| `POST /admin/verify` | Admin | Server-side farmer verification fallback and notification |
| `POST /orders/place` | Business | Validates and transactionally creates an order/reserves stock |
| `POST /orders/status` | Business, farmer, admin | Validates an order state transition, restores stock when applicable, queues notification |
| `POST /orders/mark-paid` | Business | Records cash payment for a confirmed order |
| `POST /payments/initiate` | Business | Creates an eSewa payment booking for a confirmed order |
| `POST /payments/status` | Business | Checks eSewa booking status and updates payment state |
| `POST /payments/webhook/esewa` | eSewa | Verifies the signed payment callback |
| `POST /payouts/request` | Farmer | Validates and creates a payout request |
| `POST /reviews` | Business | Creates one review for an owned, delivered order |
| `GET /reviews/farmer/:farmerId` | Signed-in user | Reads a farmer's aggregate rating and reviews |
| `POST /notifications/send` | Admin | Queues an admin notification |
| `POST /notifications/order-status` | Signed-in user | Queues an order-status notification |

Push delivery is intentionally queued in the background so slow FCM delivery
does not delay an order or status API response. In-app notification history is
stored in Firestore under `notifications/{uid}/items`.

## Run locally from Android Studio

The API is a separate Node process. Running the Flutter app alone does not start
it.

1. In Firebase Console, create an Admin service-account key for the Firebase
   project configured by the app. Save it as
   `server/service-account.json`. Keep the key private.
2. From the project root, create the local environment file:

   ```powershell
   Copy-Item server\.env.example server\.env
   ```

   Set `FIREBASE_SERVICE_ACCOUNT_PATH=./service-account.json` in
   `server/.env`. The relative path is resolved from the server directory.
3. In Android Studio's Terminal, start the API and keep it running:

   ```powershell
   cd server
   npm run dev
   ```

   A successful start prints `Harvesta API listening on port 8080`. If
   Firebase Admin credentials are absent or invalid, startup exits with an
   explicit error.
4. On the development computer, open `http://localhost:8080/health`. A healthy
   response contains `ok: true`.
5. An Android emulator uses `http://10.0.2.2:8080` to reach the development
   computer. A physical phone needs the computer's LAN IP via
   `--dart-define=API_BASE_URL=http://<computer-LAN-IP>:8080`; both devices
   must share a network and Windows Firewall must allow the Node process.

The eSewa payment flow additionally requires the server's eSewa credentials
and callback configuration. Those are not required merely to create an order.

## Diagnosing the checkout timeout

An error saying the API at `http://10.0.2.2:8080` did not respond means the
emulator did not receive an HTTP response from the Node API within the app's
20-second timeout. It is not an eSewa failure. Check, in order:

1. The API terminal is still running and printed its listening message.
2. `http://localhost:8080/health` works on the development computer.
3. The app is running in an emulator (where `10.0.2.2` is correct), or a
   physical device has the correct LAN `API_BASE_URL`.
4. Windows Firewall or another network rule is not blocking port 8080.

A timeout cannot determine whether a server-side write committed before its
response was lost. Refresh the Orders screen before retrying to avoid
accidentally creating a duplicate order.
