# harvesta

A new Flutter project.

## Run locally with Android Studio

The Flutter app uses the Node API for transactional orders, order decisions,
payouts, eSewa payment status, business reviews, and server-triggered
notifications. Login and many live Firestore reads use the Firebase client SDK.
The API must be running for the API-backed operations. See
[the full app flow and backend path](./docs/APP_FLOW_AND_BACKEND.md).

1. In Firebase Console, create a Firebase Admin service-account key for the
   `harvesta-87528` project and save it as
   `server/service-account.json`. Keep this private; `server/.gitignore`
   excludes service-account keys and `.env` files.
2. In PowerShell, create the local environment file:

   ```powershell
   Copy-Item server\.env.example server\.env
   ```

   Set `FIREBASE_SERVICE_ACCOUNT_PATH=./service-account.json` in `server/.env`.
3. Start the API in Android Studio's Terminal:

   ```powershell
   cd server
   npm run dev
   ```

   Wait for `Harvesta API listening on port 8080`. If setup is incomplete, the
   process exits and prints the cause. Check `http://localhost:8080/health` on
   the development computer. Use `npm run dev:watch` if you want TypeScript
   hot reload while developing.
4. Run `lib/main.dart` on an Android emulator. The default emulator API address
   is `http://10.0.2.2:8080`.

For a physical Android phone, connect the phone and computer to the same Wi-Fi,
allow Node.js through Windows Firewall, and set Android Studio's Flutter run
configuration **Additional run args** to
`--dart-define=API_BASE_URL=http://<computer-LAN-IP>:8080`. The phone should be
able to open `http://<computer-LAN-IP>:8080/health` in its browser. Replace the
placeholder with the computer's IPv4 address from `ipconfig`.

Without this API setup, order and admin actions cannot complete. A timeout does
not prove an order failed; refresh the order list before trying again.

## Firebase Functions

Install the Functions dependencies and deploy the Auth account cleanup trigger:

```sh
cd functions
npm install
cd ..
firebase deploy --only functions --project harvesta-87528
```

Deleting a Firebase Authentication user triggers deletion of the matching `users/{uid}`
Firestore profile, which removes that account from the admin dashboard.
