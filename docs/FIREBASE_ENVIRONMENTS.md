# Firebase environments

| Environment | Firebase project | Used by | Local config |
| --- | --- | --- | --- |
| Production | `planit-hub` ("PlanIt") | release APK/AAB, `build:web`, `deploy:web`, EAS `production` | `.env`, `google-services.json`, `GoogleService-Info.plist` |
| Development | `planitflow-dev` ("PlanIt Dev") | `expo start` / `npm run dev`, `npm run web`, `npm run build:web:dev`, `npm run build:dev` | `.env.development`, `google-services.dev.json`, `GoogleService-Info.dev.plist` |

The project IDs live in `src/config/firebaseProjects.cjs`. `planit-hub` cannot be
renamed and stays production because every installed build is bound to it.

Both projects use the Blaze plan, Firestore `(default)` Standard edition, Email/Password
and Google sign-in, email-enumeration protection, and the same password policy
(enforced; upper, lower, numeric; 10–128 characters). Development has its own users,
data, Storage bucket and budget alert, and never shares data with production.

The build scripts keep a [shared build registry](BUILD_NUMBERS.md) in the development database under `planit_builds/sequence`. Preserve this document and its `runs` subcollection when clearing test data. The registry is independent of the client Firebase configuration.

## How the environment is chosen

Expo loads `.env.<NODE_ENV>` before `.env`. Development commands set
`NODE_ENV=development`, so `.env.development` overrides the production Firebase values;
release scripts and the default `expo export` use `NODE_ENV=production`.
`GOOGLE_SERVICES_FILE` and `GOOGLE_SERVICE_INFO_PLIST` select the native config files.

`app.config.js` refuses to start a development run against `planit-hub` and refuses
native config files that belong to a different project than
`EXPO_PUBLIC_FIREBASE_PROJECT_ID`. `scripts/build-aab.ps1` and `scripts/check-web.cjs`
refuse release builds that are not on `planit-hub`.

## Google Play internal billing test

Use a separate store AAB for the internal track, with the same package
`com.artomk.planit` and upload certificate as the published app. Build in
release mode with the public Firebase values and Google web client ID from
`.env.development`, `GOOGLE_SERVICES_FILE=./google-services.dev.json`,
the PlanIt Dev Play SDK key in `EXPO_PUBLIC_REVENUECAT_ANDROID_KEY`,
`EXPO_PUBLIC_PREMIUM_SANDBOX=false` and `EXPO_PUBLIC_FORCE_TEST_ADS=true`.
Keep the EAS update channel separate (`play-test`). Check the version code
against Play Console, as EAS and local builds have separate version histories.
Use a test device or Android user profile without production data.

For this test only, set `PLANIT_PREMIUM_SANDBOX=false`,
`PLANIT_PLAY_STORE_PRODUCT_IDS=planit_premium:monthly`,
`PLANIT_BILLING_ENABLED=true`, `PLANIT_PREMIUM_TRIAL_ENABLED=true` and
`PLANIT_WEB_BILLING_ENABLED=false` in Dev Functions. Leave
`PLANIT_APP_STORE_PRODUCT_IDS` empty. Deploy `getAccountPublicId`,
`premiumAccess`, `premiumWebhook` and `reconcilePremium` together.
This switches the shared Dev account API out of simulation. Keep real
transactions out of Dev by restricting the track to license testers.
Confirm the Play purchase sheet shows a test instrument before subscribing.
Check the sandbox receipt, access after restart, renewal, cancellation and
expiration using the [Orbit checklist](PREMIUM_QA.md).

Never promote this AAB to production. Build a fresh AAB with a higher
version code, production Firebase and RevenueCat settings, and production
ads after the test passes. Keep Russia and Belarus excluded on the base plan.

## Orbit in the browser

`npm run web` starts Metro. `npm run build:web:dev` exports the same Dev
configuration to `.expo/web-dev`, outside the production Hosting directory.
Both commands enable the simulator and clear the web checkout key. Use
`PLANIT_PREMIUM_SANDBOX=true`, `PLANIT_PREMIUM_TRIAL_ENABLED=true` and
both billing switches set to `false` on Dev Functions. A verified Dev
account can start the seven-day trial and simulate payments without a card
or RevenueCat credentials. For separate Paddle Sandbox testing use the
[provider setup](../functions/README.md#web-subscriptions-with-paddle-and-revenuecat)
and start Expo directly with `npx expo start --web` after switching both
the Dev client and server out of the simulator.

Production uses the same cardless trial and a separate, explicitly confirmed
monthly purchase. See [web release checks](WEB_DEPLOYMENT.md#application-releases).

All env and native config files are gitignored. Recreate the development ones with:

```powershell
npx.cmd --yes --package=firebase-tools@15.34.1 firebase apps:sdkconfig ANDROID 1:13958402718:android:920d70d3e56d65096d218f --project planitflow-dev -o google-services.dev.json
npx.cmd --yes --package=firebase-tools@15.34.1 firebase apps:sdkconfig IOS 1:13958402718:ios:0b4a9906a9c78b346d218f --project planitflow-dev -o GoogleService-Info.dev.plist
npx.cmd --yes --package=firebase-tools@15.34.1 firebase apps:sdkconfig WEB 1:13958402718:web:9424fecd48d39a836d218f --project planitflow-dev
```

Native config is compiled into the APK, so rebuild the development client
(`npm.cmd run build:dev`) after switching environments.

## Deploying

`.firebaserc` maps `default` and `dev` to `planitflow-dev` and `prod` to `planit-hub`,
so a command without `--project` can only reach development. Always name the project:

```powershell
npx.cmd --yes --package=firebase-tools@15.34.1 firebase deploy --project dev --only "firestore:rules,storage"
npx.cmd --yes --package=firebase-tools@15.34.1 firebase deploy --project prod --only "firestore:rules,storage"
```

Each project uses separate Functions configuration. In development, account-action
email requires `DEV_SMTP_APP_PASSWORD`, `DEV_SMTP_USER`, and a separate HTTPS
`DEV_ACCOUNT_ACTION_ORIGIN` that serves the action handler for the development Auth
project. Keep these parameters in the development project and use a dedicated test
mailbox. Rotate any production SMTP password previously copied into development.
Development functions accept the development Android signing origin. Production
functions accept the Play App Signing origin.

Deploy the updated functions and rules before clients that create private share
projections or submit server-managed deletions. Verify bucket CORS for direct
authenticated browser downloads and review existing Firestore index overrides
before applying the TTL configuration in `firestore.indexes.json`.
