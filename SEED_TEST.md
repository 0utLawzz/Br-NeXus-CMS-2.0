# Sample portfolio verification

Run with Node 22+, Java 21 and the Firebase CLI after installing dependencies.

```sh
firebase emulators:exec --project demo-nexus --config firebase.test.json --only firestore "npm run test:seed"
```

The test resets only the local demo-nexus default database on port 8092.
Expected permission denials cover an unverified session, an extra client ID field and invalid case updates.
The test also covers an existing workspace, retry, fresh setup and a second admin with a marker.

The app uses the named database in firebase-applet-config.json. Compare that ID
with firebase.json before releasing rules. Use an authenticated account with
project permission. Review the rules before broad rollout.

```sh
firebase deploy --project ultimate-impact-xbcxw --only firestore:rules
```

Use Load Sample Portfolio in an empty development workspace only. Earlier
collections may remain after a failed group. Retry with the same administrator.
Existing sample IDs owned by another account stop the operation. Matching IDs
owned by the current account are left intact. Cases, audit and workspace
completion are committed together. Check the failing group in the error message.
