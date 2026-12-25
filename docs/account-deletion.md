# Account deletion deployment

The app starts account deletion after reauthentication:

1. Reauthenticate with a linked password, Google, or Apple provider.
2. Revoke Sign in with Apple using the access token on Web or the authorization
   code on iOS. When Apple verification is unavailable on the device, a linked
   password or Google account can verify deletion. The confirmation shows how
   to remove PlanIt from Sign in with Apple in the user's Apple Account.
3. Save the random receipt ID on the device. Commit the immutable `deleted_accounts/{uid}` tombstone and its receipt in the same Firestore batch.
4. The app clears the current device. At startup, unfinished local cleanup resumes after reading the receipt from the server, even if Firebase Auth has already removed the account.
5. The worker revokes cloud sessions, deletes the account's records and files, then deletes the Firebase Auth user and records completion.

The tombstone closes access while the worker retries failed cloud steps. A
request from an older version without `serverManaged` keeps the legacy client
cleanup flow. Monitor server-managed tombstones without `completedAt`.

A receipt contains only an acceptance flag and, after worker completion, an expiry timestamp. The app can read a receipt by its random ID after sign-out. Rules prohibit listing receipts. The worker sets `expiresAt` to 400 days after completion. Firestore removes expired receipts asynchronously only when the TTL policy for `account_deletion_receipts.expiresAt` is active. Verify the deployed policy separately from `firestore.indexes.json`. The timestamp alone does not delete the receipt or restrict reads by ID.

Check the expiry policy for `public_shared_schedules.expiresAt` as well. Once the private share is gone, the account worker cannot find its public copy by owner ID. Link expiry prevents access but does not remove the stored copy. Review existing expired records before enabling a policy that can delete them.

Run `npm run check:firestore-ttl -- dev` or `npm run check:firestore-ttl -- prod` to compare each TTL field in the index configuration with its deployed state. The check reads field metadata only. A pending policy can take time to activate. Rerun the check after activation. An active policy does not prove that all expired records have already been removed.

## Required deployment order

Deploy the backend and rules before releasing a client that uses this flow:

```powershell
npm.cmd --prefix functions ci
$appleSignInKey = 'C:\path\outside\the\repository\AuthKey_KEYID.p8'
npx.cmd --yes firebase-tools@15.34.1 functions:secrets:set APPLE_CLIENT_ID --project planitflow-dev
npx.cmd --yes firebase-tools@15.34.1 functions:secrets:set APPLE_KEY_ID --project planitflow-dev
npx.cmd --yes firebase-tools@15.34.1 functions:secrets:set APPLE_TEAM_ID --project planitflow-dev
npx.cmd --yes firebase-tools@15.34.1 functions:secrets:set APPLE_PRIVATE_KEY --data-file "$appleSignInKey" --project planitflow-dev
npx.cmd --yes firebase-tools@15.34.1 deploy --project planitflow-dev --only 'functions:revokeAppleAuthorization,functions:completeAccountDeletion'
npx.cmd --yes firebase-tools@15.34.1 deploy --project planitflow-dev --only 'firestore:rules,firestore:indexes,storage'
```

The first deployment of Storage rules using `firestore.exists()` requires
enabling the Firebase-managed IAM connection between Cloud Storage Security
Rules and the default Firestore database. Accept that prompt or configure the
equivalent Firebase service-agent permission before release. Confirm that the
worker's runtime identity can delete the account's documents, objects in the
project's default attachments bucket, and the Firebase Auth user. Exercise the
worker with a synthetic account before releasing the client.

The client derives the standard function URL from
`EXPO_PUBLIC_FIREBASE_PROJECT_ID`. Configure this override only if the function
is exposed through a different HTTPS URL:

```text
EXPO_PUBLIC_APPLE_TOKEN_REVOCATION_ENDPOINT=https://europe-west1-PROJECT_ID.cloudfunctions.net/revokeAppleAuthorization
```

Rebuild the native app after adding or changing the override. Never place
`APPLE_PRIVATE_KEY`, `APPLE_KEY_ID`, or `APPLE_TEAM_ID` in an `EXPO_PUBLIC_*`
variable, the client repository, EAS Update payloads, or app binaries.

## Apple secret values

- `APPLE_CLIENT_ID`: the App ID used as the `client_id`/`aud` for the native
  authorization code. For the current iOS app this is normally
  `com.artomk.planit`; verify it against the Apple/Firebase provider
  configuration before deployment.
- `APPLE_KEY_ID`: the identifier of the Sign in with Apple private key.
- `APPLE_PRIVATE_KEY`: the complete PKCS#8 `.p8` private key.
- `APPLE_TEAM_ID`: the Apple Developer Team ID that issued the key.

The function verifies the caller's Firebase ID token with revocation checking,
exchanges the one-time Apple authorization code over TLS, verifies Apple's
signed identity token and audience, compares its `sub` with the Firebase user's
linked `apple.com` provider UID, and only then revokes the Apple refresh or
access token. Token material is never returned or logged.

## Verification checklist

- Run `npm.cmd run test:account-deletion` from the repository root.
- Run `npm.cmd audit --omit=dev --omit=optional` in `functions/`.
- Deploy rules to a non-production Firebase project and test:
  - password, Google, Apple web, and Apple native deletion;
  - Android deletion for an Apple-linked account with a second linked sign-in method;
  - an account with more than 400 schedule documents;
  - nested Storage attachments;
  - active and expired owned shares;
  - retry after a forced Firestore or Storage failure;
  - an unverified account after it creates its deletion tombstone;
  - a second signed-in device attempting to write after the tombstone exists.
- Confirm the function returns HTTP 204 only after Apple revocation succeeds.
- Confirm no `.p8`, authorization code, access token, or refresh token appears
  in client logs, Crashlytics, function logs, or repository history.
