# Firebase web configuration

Before merging, set VITE_FIREBASE_API_KEY in the hosting build environment. Locally, use an ignored .env.local file and restart Vite. Without this value the app displays setup instructions and skips Firebase initialization.

Vite embeds this value in the public browser bundle. Use a Firebase web key for the project in firebase-applet-config.json. Review the key in Google Cloud Credentials and limit it to the Firebase APIs this app requires. Keep Gemini and other billable APIs off this key. Review usage metrics for unexpected traffic.

If the old key was unrestricted or misused, provision a restricted replacement, rebuild, verify sign-in and Firestore access on each intended site, then revoke the old key after checking other consumers. Removing the key from source leaves previous commits and deployed bundles intact.

[Firebase API key guidance](https://firebase.google.com/docs/projects/api-keys)
