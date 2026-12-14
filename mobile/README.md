# Nucleas phone app

A Capacitor shell around `https://os.nucleas.app/os`. The web app is the app: every change deploys with the site, and
the store build only changes when the native side does. Inside the app, `src/components/os/native/NativeBridge.tsx`
turns each new Needs You request into a phone notification you can answer without opening the app:

- **Approve / Deny** for a requested external action. Approve asks the phone to unlock first (the second confirmation).
- **Run again** after a failed run.
- **Reply** to a teammate's question by typing. A reply that matches an offered option counts as choosing it.
- Tapping the notification opens the request. Answered requests clear their notification.

Answers go to the same `/api/os/attention/answer` route as the Needs You list and the desktop bar.

## Build

Needs Node 24+ (the Capacitor 9 CLI requires it), Android Studio for Android, and Xcode on a Mac for iOS.

```bash
cd mobile
npm install
npm run sync         # copies the config into android/ and ios/ (already in the repo)
npm run android      # or: npm run ios
```

Then build and run from Android Studio or Xcode. The native projects were generated with `cap add` and are committed,
so app icons, signing and store settings live in the repo; add them there.

## Limits today

- Notifications are local: they come while the app is open or recently backgrounded. Delivery to a closed app needs
  push (Firebase Cloud Messaging for Android, APNs for iOS) and a server job that sends new requests; that needs a
  Firebase project and an Apple push key, so it is the next step.
- Sign-in with Google opens inside the app (accounts.google.com is allowed for navigation).
