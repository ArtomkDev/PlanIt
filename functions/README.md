# PlanIt Firebase Functions

## Schedule reminders and widgets

The Firestore triggers `syncScheduleWidgets` and `syncScheduleSettings` collect
relevant changes for each account over a 15-second window. A private Cloud Tasks
worker, `dispatchScheduleSync`, checks active installations and sends at most
one Expo data message per token in that batch. The payload contains identifiers
and versions only. Android installations without an Expo subscription retain
the native FCM widget path. WidgetKit keeps its own APNs delivery so it can
refresh independently when iOS does not wake the app.

Each device follows its active schedule. In selected mode it also follows the
account’s choices in `notificationPreferences.hybrid`. Switching the active
schedule leaves those choices unchanged. Each schedule is read once, even if
it is both active and selected. In all mode the phone reads the whole collection
to include new schedules automatically. Each installation reports the versions
it has applied in `scheduleSync.versions`. One silent message refreshes the
whole selection, including the daily overviews and shared live timer.

The phone validates its device session before applying the result. Android
reuses the read for a pinned widget in the selection. A widget outside the
selection reads its own schedule separately. The iOS app
can also supply a newer display cycle to WidgetKit through the App Group. Local
drafts and guest data stay on the device. A confirmed deletion cancels that
schedule’s pending alerts. A failed read leaves them in place.

The platform controls background delivery. The app requests a periodic reminder
refresh with a six-hour minimum interval and checks again on resume. Android
widgets retain their network-constrained WorkManager fallback. Offline or
force-stopped devices can still show previously scheduled reminders.

### Class Live Activities

On iOS 17.2 and later, signed-in devices register their ActivityKit tokens
through the existing authenticated `iosWidgetCloud` session. The app observes
token changes even when iOS launches it in the background. The device sends
its time zone, language, clock format and the identifiers and times of active
and pending cards. On iOS 26 the foreground app can also schedule the next
class locally for offline use. Guests use local scheduling only.

The private `dispatchScheduleSync` worker checks the session and rereads the
selected schedules at each transition. Device tasks contain only the account
and installation IDs and the expected wake time. The worker ignores obsolete
wake times, skips starts covered by local cards, and sends start, update or
end events to the Live Activity APNs topic using `WIDGET_APNS`. The key needs
access to the Live Activity topic for the signing environment. A normal
reminder can still arrive if Apple suppresses the card. An end push requires
the per-activity update token. The stale date lets the card stop showing a
countdown without that push.

### Development rollout

Use the development project first. Enable Cloud Tasks and check the existing
`WIDGET_APNS` secret for this project. The trigger identity needs permission to
enqueue tasks and act as the task service account. That account needs permission
to invoke the private worker. See the [Firebase task queue guide](https://firebase.google.com/docs/functions/task-functions).
Deploy the worker before the event triggers.

```powershell
firebase deploy --project planitflow-dev --only "firestore:rules,firestore:indexes,functions:dispatchScheduleSync"
firebase deploy --project planitflow-dev --only "functions:iosWidgetCloud,functions:syncScheduleWidgets,functions:syncScheduleSettings"
```

Verify the worker in `europe-west1` and the TTL policy for
`_internalScheduleSync.expiresAt`. If the previous `syncIosScheduleWidgets`
trigger is deployed, retire it after checking the new worker to avoid duplicate
WidgetKit invalidations. Keep the `iosWidgetCloud` endpoint.

Rebuild the native clients with the background task module and iOS background
modes. Open the updated app once on each device to register its selection.
On two devices signed in to the same account, move a class, disable a reminder,
change the daily summary time and delete a class. Verify the receiving phone’s
alerts, active card and widget while the app is in the background. Repeat with
a different pinned widget, an offline edit, a revoked session and a guest.
For push-to-start, leave the iPhone locked and add a new earlier class from
another device. Verify that one card starts, its room and gradient change
after edits, and deletion dismisses it. Repeat with a locally scheduled class.

## Branded account emails

`sendAddPasswordEmail` sends the **Create password** email for authenticated,
verified Google/Apple accounts that do not have a password yet.

`sendPasswordResetEmail` sends the **Reset password** email for both the login
screen's **Forgot password?** action and password recovery in account settings.
It accepts a POST body with `email` and `locale` (`uk` or `en`) without requiring
a session. Unknown or disabled accounts and recipient cooldowns return the same
empty success response. Requests are limited to one email per recipient per
minute and ten requests per IP address per ten minutes; recipient and IP keys
are hashed before storage.

`sendAccountVerificationEmail` sends the initial and repeated registration
verification email to the authenticated account's address. Already verified
accounts receive no duplicate email.

`sendEmailChangeEmail` requires a verified account and reauthentication within
five minutes. It sends confirmation to the new address; the account address
changes only after the signed link is redeemed on the website.

All four functions use the same SMTP sender, HTML layout, and branded website
handler with action-specific Ukrainian and English copy. Generated Firebase action links
are emailed directly and never returned to the client. The client does not fall
back to the default Firebase email sender when the custom service fails.

The shared layout in `src/accountActionEmailTemplates.js` uses the PlanIt.
wordmark, mint and pink website accents, responsive spacing, and an authored
dark palette. SMTP messages embed `assets/email-wordmark-light.png` and
`assets/email-wordmark-dark.png` as inline CID images so the logo does not depend
on fonts installed on the reader's device. The light variant (ink with a pink dot
on a white badge) is the default; clients that support
`prefers-color-scheme: dark` swap in the white variant with a mint dot.
Body text uses Arial/Helvetica. Essential formatting is inline for email clients
that remove stylesheets. The fallback displays the complete signed URL as
copyable text with visual wrapping; it never inserts characters into the URL.
The plain-text alternative also includes the complete URL.

The `light dark` color-scheme declarations let every mail app follow the reader's
theme. Clients that support `prefers-color-scheme` use the authored dark palette.
Gmail apps ignore it and invert the colors themselves; images are not inverted,
which is why the light wordmark carries its own white badge. Browser previews do
not verify Gmail's inverted rendering.

Configure the Gmail app password before deployment:

```powershell
firebase functions:secrets:set SMTP_APP_PASSWORD
firebase deploy --project planit-hub --only "functions:sendAddPasswordEmail,functions:sendPasswordResetEmail,functions:sendAccountVerificationEmail,functions:sendEmailChangeEmail"
```

Enter only the 16-character Google app password when prompted. Do not put it in
the repository, a command-line argument, a screenshot, or a chat message. The
function sends through `smtp.gmail.com:465` as `planit.app.support@gmail.com`.

The optional `PASSWORD_RESET_CONTINUE_URL` Firebase parameter can point to a
custom HTTPS continue/state URL. When omitted, the function uses
the website origin from `src/config/website.cjs`. Run `npm run config:sync` in the
repository root after changing it; Functions deploys `src/website.generated.cjs`,
which is synchronized automatically by the Firebase predeploy hook.
Existing `functions/.env.<project>` overrides must use
this production website origin as well. The continue URL includes `passwordAction`
(`addPassword` or `resetPassword`) for password links, plus `accountAction` and
`lang` for all links so the website shows the right flow.

Deploy the updated website from `../planit-website` and all four functions before
releasing the updated app. The website supports `resetPassword`, `verifyEmail`,
`verifyAndChangeEmail`, and `recoverEmail`. The app derives the function
URLs from `EXPO_PUBLIC_FIREBASE_PROJECT_ID`. Optional
`EXPO_PUBLIC_ADD_PASSWORD_EMAIL_ENDPOINT` and
`EXPO_PUBLIC_PASSWORD_RESET_EMAIL_ENDPOINT` values can override the respective
HTTPS endpoints. Verification and email change have equivalent
`EXPO_PUBLIC_ACCOUNT_VERIFICATION_EMAIL_ENDPOINT` and
`EXPO_PUBLIC_EMAIL_CHANGE_EMAIL_ENDPOINT` overrides.

The Firebase-generated `/__/auth/action` link is rewritten before sending so
the user opens the branded website handler:

```text
https://planitflow.com/{uk|en}/auth/action
```

The original Firebase `mode`, `oobCode`, `apiKey`, `continueUrl`, and `lang`
query parameters are preserved for the website handler.

For reliable inbox delivery, configure SPF and DKIM for the sender domain in
the selected SMTP provider.

## Firebase-generated notifications and older app versions

Firebase itself sends the address-change/recovery notification to the previous
address when an email change is confirmed. Older app versions may also still
request default Firebase emails. Configure those project-level templates and
their action URL as part of this release; deploying the functions alone does
not update them.

Preview the templates without credentials or any remote changes:

```powershell
npm.cmd --prefix functions run configure:auth-emails -- --project planit-hub --locale uk
```

Apply with Google Application Default Credentials that can access the existing
`SMTP_APP_PASSWORD` secret and update the project's Authentication configuration:

```powershell
npm.cmd --prefix functions run configure:auth-emails -- --project planit-hub --locale uk --apply
```

The script reads the SMTP password directly from Secret Manager and never prints
it. It patches only notification templates, SMTP settings, the default notification
locale, and the action-handler URL; sign-in providers and authorized domains are
not changed. System templates use the selected project default locale; messages
sent through the four functions use the language requested by the app.

The current `planit-hub` project rejects system-template updates with
`EMAIL_TEMPLATE_UPDATE_NOT_ALLOWED`, including when custom SMTP is included.
On 2026-10-25, an update restricted to `notification.sendEmail.callbackUri`
was rejected with the same error. The system callback therefore still uses
the Firebase default; do not report the local `planitflow.com` callback preview
as a published system setting or keep repeating the rejected update.
Publishing the shared functions template succeeds independently. Do not treat
a local configuration preview as a published system template: Firebase-generated
notifications retain their existing formatting until the project accepts an update.

The four application email functions were published with `planitflow.com` action
links and `PASSWORD_RESET_CONTINUE_URL=https://planitflow.com/` on 2026-10-25.
The domain is present in Firebase Authentication's authorized domains. The
deployment completed for all four functions; the CLI then reported that the
Artifact Registry cleanup policy was not configured. Check function state before
repeating a deployment after that post-deployment error.

## Native Apple account deletion

The iOS app calls `revokeAppleAuthorization` before deleting an Apple-linked
account. Its default URL is derived from `EXPO_PUBLIC_FIREBASE_PROJECT_ID` in
`europe-west1`; `EXPO_PUBLIC_APPLE_TOKEN_REVOCATION_ENDPOINT` is an optional
HTTPS override. The function verifies recent Firebase authentication and checks
that the Apple identity belongs to the same account before revoking the token.

Configure `APPLE_CLIENT_ID`, `APPLE_TEAM_ID`, `APPLE_KEY_ID`, and
`APPLE_PRIVATE_KEY` in Firebase Secret Manager before deployment. The native
client ID must match the iOS bundle identifier (`com.artomk.planit`). Use an
Apple Sign in with Apple key from the same developer team. Supply the private
key through a local file, rather than a command-line value or app environment:

```powershell
firebase functions:secrets:set APPLE_CLIENT_ID --project planit-hub
firebase functions:secrets:set APPLE_TEAM_ID --project planit-hub
firebase functions:secrets:set APPLE_KEY_ID --project planit-hub
firebase functions:secrets:set APPLE_PRIVATE_KEY --project planit-hub --data-file "<private-key.p8>"
firebase deploy --project planit-hub --only "functions:revokeAppleAuthorization"
```

Verify all four email endpoints and the Apple endpoint in the configured
project before releasing. A GET request should return `405 Method Not Allowed`;
`404` means the app cannot reach its required handler at that address. This
read-only smoke check does not send emails or revoke credentials. Complete an
authenticated deletion test on an iOS build after deployment.

## PlanIt Orbit

Test in `planitflow-dev` first. Each Firebase project needs its own store
configuration, secrets and app keys. Keep the optional flags off until the
corresponding services are ready. Set function environment flags during both
deployment discovery and runtime, then redeploy the affected functions.
Review the updated legal documents and store privacy disclosures before release.

### Test Orbit in planitflow-dev

Use the signed-in development client or localhost with a verified Dev account.
In Settings → PlanIt Orbit, start the seven-day trial or expand the Dev
subscription panel. A simulated purchase grants a calendar month. Cancel
renewal to keep the remaining term, renew to extend it, or end access now to
test a downgrade. Restore checks the current term and cannot revive an expired
one. Simulated renewals require a button press. Reset clears that account's
test term and trial history. It leaves manual grants, receipts, files, saved
plans and assistant usage alone. Use an account without a manual grant to
test switching to Free.

In that panel, simulate a pending payment before buying. The pending state
lasts 15 minutes unless you approve or decline. It grants no monthly access.
With an active test term, simulate a failed renewal to start a 48-hour Dev
grace period. Verify the warning on a second device, then renew to recover
or simulate a refund. A refund ends only the simulated subscription. Trial
and manual grants keep their original expiry. These durations are for QA.

The Dev simulator never calls either store or RevenueCat. It tests account
access across devices and the same server limits as a paid term. Test native
payment sheets, receipts and webhooks separately with store sandbox products.

The local client and Functions settings below are gitignored. For another
development checkout, add these lines to the existing `.env.development`
with its Dev Firebase settings and App Check site key. Restart Metro.

```dotenv
EXPO_PUBLIC_PREMIUM_SANDBOX=true
EXPO_PUBLIC_TASK_ASSISTANT=true
EXPO_PUBLIC_REVENUECAT_IOS_KEY=
EXPO_PUBLIC_REVENUECAT_ANDROID_KEY=
```

In `functions/.env.planitflow-dev`, retain the existing recognition settings
and set the following flags. If the optional Dev email sender is unconfigured,
non-interactive function discovery also needs explicit empty defaults for
`DEV_SMTP_USER=` and `DEV_ACCOUNT_ACTION_ORIGIN=`. Preserve existing values.
The mail functions still require their own secret when deployed.

```dotenv
PLANIT_PREMIUM_SANDBOX=true
PLANIT_PREMIUM_TRIAL_ENABLED=true
PLANIT_BILLING_ENABLED=false
PLANIT_TASK_ASSISTANT_ENABLED=true
```

The following command covers the basic Dev simulation and draft requests.
For the owner panel include `manageAccountAccess`. For plan and reminder
updates, use the new Firestore rules with `syncScheduleWidgets`,
`syncScheduleSettings` and `dispatchScheduleSync` before updating clients.
Keep the existing Storage rules until the client rollout described below.

```sh
npx --yes --package=firebase-tools@15.34.1 firebase deploy --project planitflow-dev --only functions:premiumAccess,functions:getAccountPublicId,functions:reserveAttachmentUpload,functions:taskAssistant --non-interactive
```

Dev uses the task assistant settings and limited-use App Check setup below.
The pilot sets `dailyLimitMicros` to 50000 for the entire Dev project. The
optional demo accepts a paragraph or separate lines, up to five tasks.
The client checks dates, subjects and class times
locally against the selected schedule. A successful demo uses one personal request without contacting
OpenAI. New local Dev chats start in OpenAI mode. Use the AI tab header
to switch to Demo. The device remembers this choice per account
and schedule. Sending messages in this mode can incur provider costs.
Queued messages keep the mode and local date from when they were sent.

To check the complete flow with the Dev college schedule, open Tasks,
select that schedule and open the AI tab.
Switch to Demo. Enter `Теорія ігор: домашнє завдання 5`,
`БД: лабораторна робота 6` and `Здати лабораторну роботу 5` on separate
lines. Expect two class links and one date-only task. Check the practical
class for the database assignment, select another date for the same subject,
and verify the time after saving and reopening. A manual class selection
does not consume a second request.

Open Weekly plan after saving. Classes from every schedule block out busy
time even when only some schedules contribute tasks. Review any work that
does not fit before the deadline. Save, complete a task and return to Tasks
to check its status. After ending test access, open the saved plan again.
Completing tasks remains available with Free. Signed-in users sync the
active plan and saved copies through schedule settings. Guest data remains
on the device. On the first use, the client imports an existing local plan
if the account has no synced plan. Deploy the updated `premiumAccess` and
`getAccountPublicId` before releasing the client. Free previews and guest
plans stay local. Each signed-in Free save needs a connection. The
client stages the plan locally and sends a random operation ID to
`premiumAccess`. A transaction on the private account admits one ID,
recognizes retries and returns the next eligible timestamp after seven days.
Legacy one-time receipts do not block the first new save. Moving or completing
blocks in an existing plan spends no allowance. The plan itself
still syncs through schedule settings. Verify simultaneous saves on two
devices and recovery after a lost response. An automatic
replan runs in the foreground and on resume. Silent notifications can
refresh reminders on supported devices when permission and delivery allow.

The server recognizes simulated terms only in `planitflow-dev` with sandbox
enabled and billing off. Disable the simulator and redeploy all four functions
before switching to store sandbox receipts. Trial dates still apply. Remove
the client sandbox flag and restart Metro for store testing.

### Access and seven-day trial

Deploy `getAccountPublicId`, `premiumAccess` and `completeAccountDeletion`.
The client reads the access record at sign-in, on resume, when connectivity
returns and every 15 minutes in the foreground. The Orbit screen shows the
local access deadline when offline. An elapsed cache entry pauses local
Orbit features while the client checks access. A device that has lost
connectivity cannot end another device's synced focus timer on that basis.
The latest active end date across a manual grant, trial and verified
subscription wins. A lifetime grant remains active indefinitely. The
device can use an unexpired cached grant for at most 24 hours for local
features. The server checks cloud permissions on each request.

Set `PLANIT_PREMIUM_TRIAL_ENABLED=true` for both `getAccountPublicId` and
`premiumAccess`. Remove the legacy `PLANIT_TRIAL_WEB_ONLY` setting from both
functions. Android, iOS and the web offer one seven-day trial per eligible
verified PlanIt account. Activation requires an explicit request. It does
not create a paid subscription. The Firestore transaction checks the account
and records the original expiry. Keep that value after expiry so subsequent
requests from any device cannot start another trial.
On the web the buyer may separately authorize a paid month during the trial.
Billing starts immediately. The trial keeps its original end date, including
after a canceled checkout or refund, and never extends the paid period.
An active manual grant or store subscription still blocks a new checkout.
Switching off the flag stops new trials and preserves existing end dates.
After expiry, check that saved weekly plans remain readable, the current
palette remains applied, and new plans and palette selections respect access.

### Web subscriptions with Paddle and RevenueCat

The web checkout is off by default. Paddle handles checkout, applicable
transaction taxes, receipts and the customer portal. RevenueCat maps the
receipt to the same private account ID that PlanIt already verifies.
No Paddle API credential belongs in the browser or Firebase client config.

1. Start with a separate Paddle Billing sandbox and RevenueCat development
   project. Follow the [Paddle provider setup](https://www.revenuecat.com/docs/web/integrations/paddle)
   for the Web SDK. Configure the web domain and default payment link,
   turn off abandoned-cart recovery emails and grant the required API
   permissions, including Customer portal sessions (Write), Customer
   authentication tokens (Write) and Payment methods (Read). Configure
   Paddle notifications to RevenueCat using the provider instructions.
   The PlanIt webhook accepts RevenueCat notifications only. Before a price
   is available, set `PLANIT_REVENUECAT_WEBHOOK_TEST=true` and deploy
   `premiumWebhook` with the webhook secret. Send a test event from
   RevenueCat. Authenticated `TEST` events return HTTP 200 without touching
   accounts. Other events return 503 until products are configured.
   Remove the flag when deploying the full catalog. RevenueCat requires
   [HTTP 200 for successful deliveries](https://www.revenuecat.com/docs/integrations/webhooks).
   Choose the [payment methods](https://developer.paddle.com/concepts/payment-methods/)
   for recurring payments in Paddle. To offer optional saving for future
   purchases, enable [Allow saved cards](https://developer.paddle.com/build/checkout/saved-payment-methods/)
   in Checkout settings. This is separate from keeping a method for renewals.
   Verify that the checkout presents the opt-in and that buyer emails work.
   In Live, check identity verification and website approval separately.
   Reopen Checkout settings after saving the
   [default payment link](https://developer.paddle.com/build/transactions/default-payment-link/).
   Paddle can save other settings while rejecting an unapproved URL.
   RevenueCat recommends `https://pay.rev.cat` for a new integration.
   A custom destination must initialize Paddle.js to handle `_ptxn` links
   from receipts and payment updates.
2. Create a fixed monthly recurring Paddle price without a trial or intro
   offer. PlanIt runs its own seven-day trial. Enable supported local
   currencies and review tax-inclusive prices in checkout. Import the
   Paddle price into RevenueCat, attach it to entitlement `premium` and
   make it the monthly package of the current offering. Verify the imported
   product identifier equals the Paddle `pri_…` price ID. Keep purchases
   with the original App User ID. Avoid account transfers.
3. Use the REST and webhook secrets and endpoint in steps 3–4 below, with
   the `DEV_` prefix in development. Keep both `PLANIT_BILLING_ENABLED=false`
   and `PLANIT_APP_STORE_BILLING_ENABLED=false` for a web-only release.
   Set `PLANIT_PREMIUM_SANDBOX=false` and
   `EXPO_PUBLIC_PREMIUM_SANDBOX=false` to disable the independent PlanIt
   simulator. Set `PLANIT_PADDLE_PRICE_IDS` to the exact imported price ID
   on Functions. Configure `getAccountPublicId`, `premiumAccess`,
   `premiumWebhook` and `reconcilePremium` together. The price list alone
   enables verification, portal access and reconciliation. Production
   accepts only live Paddle receipts, development only sandbox receipts.
4. The browser build needs the **public RevenueCat Paddle app SDK key**
   (`pdl_…`) in `EXPO_PUBLIC_REVENUECAT_WEB_KEY`. Never supply a Paddle
   API key, REST secret or webhook credential. Set
   `PLANIT_WEB_BILLING_ENABLED=true` only in the target backend after the
   price, webhook route and app key match. Test in development first.
   Follow the [web checks](../docs/PREMIUM_QA.md#вебоплата-paddle).
   Production requires separate onboarding, domain approval and live keys.
5. To stop offering checkout, set `PLANIT_WEB_BILLING_ENABLED=false`.
   Keep the price list, secrets, provider integrations, entitlement,
   webhook and scheduler in place. Existing subscriptions may still renew.
   This flag suppresses PlanIt checkout. For a provider-wide sales freeze
   also check open checkouts and any other purchase links in Paddle.
6. To change the monthly price, pause new checkout and configure
   `PLANIT_PADDLE_PRICE_IDS` as a comma-separated list with the new price
   first, followed by all previously sold IDs. Match the current offering
   to the first ID before reopening sales. Confirm that old receipts keep
   working. An unrecognized price on an existing Paddle entitlement raises a
   verification error and preserves the last verified expiry. It cannot
   grant or extend access. Never log management URLs or their query strings.

For live portal access create a separate Paddle API key with only
`transaction.read` and `customer_portal_session.write`. Store it as
`PADDLE_PORTAL_KEY` in the production project's Secret Manager and deploy
`premiumAccess` and `reconcilePremium`. Before expiry create a replacement,
add a new secret version and redeploy both functions. Check the portal actions,
the refund preview and the scheduled worker before retiring the old key.

For a current Orbit purchase, the server matches the RevenueCat receipt
against the completed Paddle transaction, including its subscription, price
and `custom_data.rc_user_id`. Each click creates a fresh
[Paddle portal session](https://developer.paddle.com/build/customers/integrate-customer-portal/).
Management opens the subscription details. Payment changes open the update
form. The overview shows saved methods and receipts. Never cache a portal token.
After expiry or a refund the server checks the historical RevenueCat receipt
against the completed Paddle transaction and uses the saved public portal ID
to validate a fresh overview link. A portal ID alone cannot open the portal.
The web app keeps Orbit open while Paddle opens in a separate tab.
Paddle requires replacing a method before [removing it](https://developer.paddle.com/api-reference/payment-methods/delete-customer-payment-method/)
while it is in use. Updating a past-due subscription can collect the balance.

### Orbit refund review on the web

The production web form verifies the latest payment against RevenueCat and
Paddle. Keep the portal key limited to reading transactions and creating
customer portal sessions. The scheduled worker and the private Firestore
trigger use `PADDLE_REFUND_KEY` for adjustments. Only `finishRefundedOrbit`
gets `PADDLE_CANCEL_KEY` with Subscriptions Read and Write. Rotate all three
keys before expiry. Never put them in app configuration or client logs.
The buyer can also contact [Paddle](https://paddle.net/) directly.

For new requests in production, set `PLANIT_ORBIT_AUTO_REFUNDS=true`
and enable support notifications. PlanIt queues a full refund request for
the last verified single Orbit charge, including monthly renewals, through
360 hours after capture (inclusive). The first server receipt time counts
even if the worker runs later. Late or ambiguous payments go to manual
review. Existing reviews stay manual. Paddle makes the final decision.

Set `PLANIT_ORBIT_CANCEL_REFUNDED=true` in production and deploy
`finishRefundedOrbit` and `premiumWebhook`. A verified RevenueCat refund
signals the private worker through the existing refund record. Scheduled
Paddle reconciliation also triggers it when the status becomes approved.
The worker checks the full adjustment, buyer, amount, original transaction,
price, current term and a still-scheduled cancellation before requesting
[immediate cancellation](https://developer.paddle.com/build/subscriptions/cancel-subscriptions/).
An explicit choice to keep renewing, partial refunds and other terms are
excluded. The worker never removes cards. It preserves the original request
and records the outcome in `cancellationResult`. Retries after a lost response
check the current subscription first. Monitor failed trigger deliveries.

Before sending, the worker checks ownership, the capture time, the amount,
the currency and existing adjustments. It records an attempt before the
financial write. After a timeout it checks Paddle again without repeating
the write. If the outcome is still unclear, support receives a review
alert. Always check Paddle for prior attempts before intervening.

For active renewals the combined action saves a draft for 24 hours. The
customer confirms cancellation in Paddle. A matching cancellation on the
original receipt releases the draft for processing when the buyer checks the
status or when the scheduled worker runs. An explicit choice to keep the
subscription or an already stopped renewal skips the draft. A request never
changes the customer's access or subscription by itself.

1. Deploy `premiumAccess` and `reconcilePremium` before publishing the web
   app. Set `PLANIT_ORBIT_REFUND_NOTIFICATIONS=true` for the scheduled worker
   to send internal alerts via the existing `SMTP_APP_PASSWORD` secret.
   The worker processes up to 30 due documents every 30 minutes. Monitor
   failures and the age of open requests in `_internalOrbitRefunds`.
2. With trusted operator credentials for Firestore, run
   `npm --prefix functions run orbit:refunds -- planit-hub list`. Payment
   amounts use the smallest currency unit. Match the transaction ID, date,
   amount and any prior adjustments in Paddle before acting. Check that the
   renewal state matches the customer's choice. Treat repeat emails for one
   transaction as the same case.
3. To grant a refund, use the [Paddle transaction dashboard](https://developer.paddle.com/build/transactions/create-transaction-adjustments/).
   Review the reason and amount before confirming. The worker reads the
   decision from Paddle. If a refund is pending or has already been issued,
   do not issue another. To decline a request still under PlanIt review,
   run `npm --prefix functions run orbit:refunds -- planit-hub decline <txn_id> --confirm`.
   The buyer can check the decision in Orbit. Handle unresolved cases,
   support mail and retention under the published support policy.

### App Store and Google Play subscriptions

PlanIt uses bundle ID and Android package `com.artomk.planit`. Configure the
two native apps in the same RevenueCat project as the corresponding web
environment. Keep the App Store and Google Play service keys out of the app,
Git, build logs and Firebase client configuration.

| Store | Product to link to the monthly package | Credentials in RevenueCat |
| --- | --- | --- |
| App Store | `com.artomk.planit.premium.monthly` in the PlanIt Orbit subscription group | [Apple In-App Purchase key](https://www.revenuecat.com/docs/service-credentials/itunesconnect-app-specific-shared-secret/in-app-purchase-key-configuration), Key ID and Issuer ID |
| Google Play | Subscription and base plan joined by a colon, e.g. `planit_premium:monthly`. Confirm both IDs in Play Console first. | [Dedicated Play service account](https://www.revenuecat.com/docs/service-credentials/creating-play-service-credentials) with access to PlanIt |

Stage Apple independently in `functions/.env.planit-hub`. Keep the existing
Paddle and Play settings. Once the product and RevenueCat app are ready,
set the public iOS SDK key from the same project as the REST key.

```dotenv
PLANIT_APP_STORE_PRODUCT_IDS=com.artomk.planit.premium.monthly
PLANIT_REVENUECAT_IOS_PUBLIC_KEY=
PLANIT_APP_STORE_BILLING_ENABLED=false
PLANIT_APP_STORE_SANDBOX_UIDS=
```

Without a valid `appl_…` key, production omits the Apple store from account
responses. With a key and sales paused, the app can restore purchases.
Turn on `PLANIT_APP_STORE_BILLING_ENABLED=true` for the TestFlight purchase
test and App Review. Set it back to `false` to pause new purchases and
keep the product IDs and key in place. Deploy the four functions in step 3
for each configuration change. The next account refresh picks up the offer.

Each list is scoped to one store. Enter the current product first, then
previously sold identifiers separated by commas. Keep older identifiers
when pausing sales or migrating products. A malformed entry stops checkout
for that store. With the simulator off, configured products still require
the server secrets for verification, restoration and reconciliation even
when sales are paused. The Play receipt includes the subscription ID and
base plan in separate fields. Both must match.

1. Configure an auto-renewing monthly product in each store. The target
   US price is $1.99. The app displays the localized store price.
   Leave store trials, introductory offers and Family Sharing off for this
   release. Connect [Apple server notifications](https://www.revenuecat.com/docs/platform-resources/server-notifications/apple-server-notifications)
   and [Google real-time developer notifications](https://www.revenuecat.com/docs/platform-resources/server-notifications/google-server-notifications)
   to the corresponding RevenueCat app. Preserve existing production destinations.
2. Attach both products to the RevenueCat entitlement `premium` and the
   monthly package of the current offering (period `P1M`). Use the restore
   behavior “Keep with original App User ID”. PlanIt supplies a private
   random UUID. Avoid anonymous purchases and account transfers. Deleting
   the account removes that mapping. It does not cancel a store subscription.
3. Store the RevenueCat REST v1 secret for subscriber reads in Secret Manager
   as `REVENUECAT_API_KEY` and a separate high-entropy webhook token as
   `REVENUECAT_WEBHOOK`. Prefix both names with `DEV_` in development.
   Grant the runtime access to the secrets. For store testing in Dev, disable
   the independent simulator in both the client and server configuration.
   Use `PLANIT_BILLING_ENABLED` for Google Play and
   `PLANIT_APP_STORE_BILLING_ENABLED` for Apple. Dev uses the Play flag for
   both stores when the Apple flag is unset. Deploy `getAccountPublicId`,
   `premiumAccess`, `premiumWebhook` and `reconcilePremium` together. Allow Cloud
   Scheduler to invoke the function. Every 30 minutes it checks up to 100
   billing IDs and continues from the saved cursor on the next run. Monitor
   the oldest unchecked account as the audience grows. A failed lookup
   records a verification error and leaves the last verified expiry intact.
   The same applies if a Orbit entitlement references a missing receipt.
   A verified removal or refund takes effect on the next successful read.
4. Send purchase, renewal, cancellation, expiration, refund and transfer
   events to `https://europe-west1-<project>.cloudfunctions.net/premiumWebhook`
   with `Authorization: Bearer <token>`. Store only the token in the secret.
   The webhook fetches current subscriber data. Neither a client claim nor
   the event body grants access. Apple and Google receipts qualify, as do
   explicitly configured Paddle prices. Dev accepts sandbox receipts only.
   Production requires live receipts by default. For TestFlight and App
   Review, list only dedicated verified Firebase Auth UIDs with no paid history
   in `PLANIT_APP_STORE_SANDBOX_UIDS`, separated by commas. This allows verified
   Apple sandbox transactions for those accounts only. Use the corresponding
   private `billingId` values if restricting [RevenueCat sandbox access](https://www.revenuecat.com/docs/test-and-launch/sandbox).
   Include sandbox events in the webhook. Remove the UIDs after review,
   redeploy and sync the accounts to clear sandbox access.
5. The release iOS app links RevenueCat even before a key exists. Only
   authenticated `premiumAccess` preparation returns the public iOS SDK key.
   Keep the REST key in Secret Manager. Dev clients can still use a local
   `EXPO_PUBLIC_REVENUECAT_IOS_KEY` when the Dev server has no key. Android
   reads `EXPO_PUBLIC_REVENUECAT_ANDROID_KEY` (`goog_…`) at build time.
   The web channel has its own settings above. Expo Go cannot make purchases.
6. Before opening sales, complete the storage rollout below and test on
   both platforms with sandbox accounts. Cover cancellation of the purchase
   sheet, pending payments, restore on another device, a different PlanIt
   account on the same phone, renewal, billing grace, refund, expiry, a delayed
   webhook and account deletion. Verify the reviewer build and its backend
   configuration with the relevant store before submission.

### Optional task assistant

Deploy `taskAssistant` with `PLANIT_TASK_ASSISTANT_ENABLED=true`.
Use the recognition key, salt, region, App Check limited-use tokens and
runtime permissions described under Optional schedule recognition. The
recognition feature has its own enable flag and quotas. Set Firestore TTL
on `expiresAt` for the `_internalTaskAssistant` collection group. Review
`reported == true` receipts daily within the 48-hour retention window.
They contain no submitted text or drafts. Account counters expire after
eight days of inactivity.

Create `_internalTaskAssistant/settings` with `enabled: true` and a positive
integer `dailyLimitMicros` (default 500000 microdollars). For the pilot the
server also limits attempts to 1000 per project and 100 per network over
24 hours. It reserves 2000 microdollars per attempt and reconciles reported
usage. Check actual model availability, moderation, regional support, spend
and capacity before promising quotas. Set `enabled: false` to pause new work.

Set `EXPO_PUBLIC_TASK_ASSISTANT=true` on clients or use `web` for web only. Configure
`EXPO_PUBLIC_RECOGNITION_RECAPTCHA_KEY` on web. Each draft request needs a
verified account, adult confirmation and consent. Up to five tasks can be
reviewed per command. A successful draft consumes one of three free requests
per 24 hours or 25 Orbit requests per 24 hours. Windows start with the
first successful draft in each tier. Test retries, reports and expiry with
synthetic data before release.

### Assistant costs and support

Deploy `manageAccountAccess` with the assistant functions. The owner panel
shows 30 UTC days of counts and token estimates, recent reports by category,
subscription and trial counts, and unresolved purchase verification errors.
It counts each remaining account with verified subscription history once
as a conversion. The 30-day count uses the first verification of an active
store subscription. Manual grants and trial starts do not count as purchases.
The last scheduled check shows errors and accounts checked in that batch,
separately from the current total of accounts with unresolved errors.
Owners can change the Free and Orbit request counts independently (1–100)
after a fresh passkey check. Window lengths stay fixed. Dev can reset an
account's test counters using the same `DEV_RECOGNITION_SALT` as the assistant.
Project and network budgets still apply. Monitor budget warnings at 80%
and 90% in the panel and in function logs.

For a cost pilot, use a separate OpenAI project for the assistant alone.
Set `PLANIT_ASSISTANT_DEDICATED_KEY=true` and bind `ASSISTANT_KEY`
(`DEV_ASSISTANT_KEY` in Dev) to its project key. Keep the recognition project
separate. On the operator workstation, select Firebase admin credentials
for the intended environment and provide `PLANIT_ASSISTANT_OPENAI_PROJECT`
and `OPENAI_ADMIN_KEY` through the process environment. Keep the organization
admin key out of all clients, Functions, logs and version control.

Run `npm --prefix functions run assistant:costs -- planitflow-dev` for Dev
or select `planit-hub` for production. This imports daily USD totals for the
last 29 completed UTC days, replacing previously imported amounts on reruns.
Use the [organization costs API](https://developers.openai.com/api/reference/resources/admin/subresources/organization/subresources/usage/methods/costs)
for reconciliation. Check dates and project isolation before interpreting
the average. The owner panel shows how many live requests fall on days with
imported charges. A nonzero charge on a day without live requests or a negative
net total suppresses the projection until the records are reconciled.
The 30-day projection uses the configured Orbit quota and the average cost
over both tiers on matched days. Adjust the per-subscription USD amount locally
to model the funds left for AI after other expenses. This input changes neither
store prices nor server limits.
At $1.99 gross per 30 days the ceiling is about $0.00265 per request before
store fees, taxes, Firebase, Free usage and other expenses. Verify margins
with a representative live pilot before enabling sales.

## Attachment storage quotas

The release order matters. The new Storage rules require an upload grant for
every new object. All current clients request grants automatically. Older
versions without grant support can still read and remove their files under
those rules, but cannot upload.

1. Test on `planitflow-dev` first. Deploy `reserveAttachmentUpload` in
   `europe-west1`. Its runtime needs Firestore access and permission to list
   objects in the project's default bucket. Confirm the clients use that
   bucket, and that Storage rules can read Firestore.
2. Roll out web and both native clients. During the 0.3.1 transition,
   `planit-hub` requires grants for audio and video. Older clients can still
   upload previously supported formats without a grant. Those direct writes
   bypass the aggregate quota. The deployed rules retain the owner, session,
   restriction, deletion, file size and MIME checks. Deploy Firestore and
   Functions separately to preserve this compatibility.
3. Once supported clients request grants, deploy `storage.rules` before
   offering paid storage. Check simultaneous uploads, compression, removal,
   and expiry on a test account. Retain the grant flow on client rollback
   while the new Storage rules are live.

Each grant covers a single object and its exact size after compression. The
server counts objects and pending uploads against 50 MiB per free account
or 500 MiB with active Orbit, including trials. Each file is still limited
to 20 MiB. A grant stores a path digest, size and expiry in the owner's
`account_security` document. The client releases it after each transfer.
Unreleased grants stop authorizing writes after at most ten minutes and are
pruned on later reservations. Completed objects count toward usage until
deleted. Expiry of Orbit blocks only new uploads above the free limit.

## Public account IDs and recognition access

Deploy `getAccountPublicId`, `completeAccountDeletion` and `recognizeSchedule`
before releasing this client. Preserve the target project's recognition
environment and secrets described below. IDs work independently of AI.

During a verified user's app session, the app sends an authenticated
POST with an empty JSON object to `getAccountPublicId`. A transaction assigns
one random code such as `ABCD-2345` per Firebase account and project, including
existing accounts. It reserves both directions in `_internalAccounts/{uid}`
and `_internalPublicIds/{publicId}`. The default Firestore deny rule covers
both collections. The endpoint returns the caller's own public ID. When applicable it also
returns active Orbit expiry (UTC milliseconds or `lifetime`), their restriction expiry or the owner's enrollment stage. Never
accept a public ID as proof of identity or expose the reverse lookup to clients.
Account deletion removes the access record and leaves only `{ retired: true }`
at the old code so it cannot be reassigned.

Run these commands from the repository root with trusted Application Default
Credentials for the intended project. Replace the example code with the one
copied from the account. Check the project and code before granting access.

```sh
npm --prefix functions run recognition:access -- planitflow-dev ABCD-2345 status
npm --prefix functions run recognition:access -- planitflow-dev ABCD-2345 grant
npm --prefix functions run recognition:access -- planitflow-dev ABCD-2345 revoke
```

The command checks both mappings and the deletion marker. It changes only
`entitlements.unlimitedRecognition` on the private account record. A grant
takes effect on the next reservation. Refresh usage in the picker to see it.
Granted requests do not use the standard account or installation allowance.
Revoking access restores the unused portion of the current window. Network,
project, spending, concurrency, verification and consent controls still apply.
Future features can add independent entitlement fields to the same account
record. Keep billing decisions and all access changes on trusted backends.

## Owner access in Settings → Administration

Deploy `manageAccountAccess`, `getAccountPublicId`, `recognizeSchedule` and
`completeAccountDeletion`, the Firestore and Storage rules, Hosting and
the native clients for the same project. Use `planitflow-dev.firebaseapp.com`
in development and `app.planitflow.com` in production for the passkey
relying party. The web route is `/settings/admin`. Configure the App Check
site key even when recognition is hidden. All platforms need limited-use
App Check tokens for the registered Firebase app.

Roll out the updated owner API and the web, Android and iOS clients together.
Older clients cannot authorize changes without sending the panel ticket.
Test on the development project first. Confirm that a regular account cannot
open the tools, that switching away locks the panel, and that an expired or
revoked login cannot look up an account or finish a change.

The native builds must include `react-native-passkey`. Rebuild after changing
the iOS webcredentials entitlement or native dependencies. For Hosting, write
the two JSON files returned by `scripts/app-associations.cjs` for the target
project into the exported client before deployment. The production web
preparation script already does this. Verify both files under `/.well-known/`
return HTTP 200 and JSON without redirects. Keep the iOS application identifier,
project-specific Firebase app IDs and Android signing fingerprints in sync
with the signed builds. Android assertions must use an allowed APK signing
origin. iOS assertions use the HTTPS relying party origin.

In dev this endpoint uses the existing recognition runtime identity.
Before a production rollout, provision `planit-access@planit-hub.iam.gserviceaccount.com`
with App Check Token Verifier and a custom role containing
`firebaseauth.users.get`, `datastore.databases.get`, and
`datastore.entities.get/create/update/list`. The activity log and member queries
require list access. Keep the role free of Auth mutation,
Firestore deletion, secret access and user impersonation permissions.
Restrict IAM, code deployment and database administration separately.
Anyone who can rewrite server code or private Firestore data is inside
the trust boundary. Protect these Google accounts with separate security
keys. Keep administrator credentials off client devices.

### User-shared error logs

Deploy `accountDiagnostics`, `manageAccountAccess` and `completeAccountDeletion`
with the Firestore indexes. Verify that TTL is active on
`_internalDiagnostics.expiresAt` and that `entries` is exempt from indexing.
Clients have no direct Firestore access to this collection.

From Settings → About PlanIt → Diagnostics a verified user can review and
send up to 50 warnings and errors from the current session. `accountDiagnostics`
accepts `share`, `status` and `remove` for the authenticated account only.
Each upload replaces the previous log. A 30-second cooldown limits uploads.
Withdrawal removes the content even during the cooldown. The server rejects
reads after 24 hours independently of when Firestore removes expired records.

In Administration, check the public ID and open Error log. The `diagnostics`
action requires a valid panel ticket and an active review of that account.
The activity log records the lookup without copying the messages. To verify
revocation, withdraw the shared log on the device and refresh the owner view.

### Enroll a single owner

Use trusted Application Default Credentials on the operator's computer.
Verify the Firebase UID independently in Authentication and match it to
the public ID shown in the intended PlanIt account. Replace the sample
values below. Preparation fails if an owner record already exists.

```sh
npm --prefix functions run owner:access -- planitflow-dev ABCD-2345 prepare FIREBASE_UID
```

1. Within 15 minutes, sign in again in the correct build or at the web origin. Open
   **Settings → Administration**. Select **Create admin
   passkey**. A hardware security key with a PIN is preferable. Keep it
   separate from the sign-in credential.
2. Select **Verify saved passkey**. If the manager doesn't suggest the key,
   turn on **Choose a passkey manually** and retry. The same registered key
   must sign this fresh challenge before activation. Copy the 32 hexadecimal
   characters PlanIt calculates from the signature. Repeating this step
   invalidates the previous fingerprint. Use only the value displayed by
   PlanIt on your own device. The client cannot activate its own key.
3. Run the activation command on the trusted computer. Reopen Settings.
   Opening Administration requests the registered passkey immediately.
   The app signs out five minutes after the Firebase sign-in, including
   when the panel has closed. A fresh login is required for further use.

```sh
npm --prefix functions run owner:access -- planitflow-dev ABCD-2345 activate FINGERPRINT
```

For a lost key, unexpected registration, expired setup or emergency cutoff,
disable the binding immediately. This also removes outstanding challenges.
Review IAM activity and target account history, revoke suspicious Firebase
sessions, and repeat enrollment from a trusted device when appropriate.
Disabling the console preserves existing user entitlements.

```sh
npm --prefix functions run owner:access -- planitflow-dev ABCD-2345 disable
```

### In-app announcements and AI controls

See the [operator guide](../docs/ANNOUNCEMENTS.md) for setup, publishing,
emergency shutdown and release checks. Publication is off by default.
Deploy `reviewAnnouncement` separately from the ordinary owner handler.
Only the review endpoint needs the dedicated moderation secret. The
operator can clear and lock the inbox even if the panel is inaccessible.
Pausing a configured AI service blocks new requests at its existing quota
transaction. It leaves prior usage, reports and accepted work intact.

### Activity log

Each Firebase project has one owner document. Preparation reserves it until
explicitly disabled or the account is retired. A new unlock invalidates the
previous ticket. Deploy the server before clients that request the log.

Open **Administration → Activity log** with an unlocked session. The server
creates a separate `_internalOwnerAudit` document in the same transaction as
each change. Viewing a page also creates an entry. Match a passkey request
and its result by request ID. For multi-query reads, check the result after
authorization. A post-authorization failure can follow a committed change,
for example if deleting the photo from Storage fails. Check the account
before retrying. A challenge alone does not establish that a change occurred.

The server derives account and platform from Firebase Auth and App Check.
The observed IP may belong to a proxy. Device details are client reports.
CLI and system entries identify their source and affected account. Use
Cloud Audit Logs for the operator identity when data access logging is enabled.
Use function request logs for traffic rejected before authentication.
Do not grant client access to the collection. There is no client or panel
operation for altering or deleting events. Account removal leaves the log
intact. This protection does not extend to privileged database operators.

### Scope and review

- Administration requires a verified email and a direct password, Google or
  Apple sign-in. Restored sessions and restricted accounts are ineligible.
- A passkey unlock returns a ticket bound to the Firebase app and exact ID
  token. The server stores hashes. Token refresh requires another unlock.
  The client holds the ticket in memory and sends it for each lookup and
  both steps of a change. Each change needs a separate verified signature.
- Closing the panel or backgrounding PlanIt clears the local session and
  requests server invalidation. Android can briefly leave the foreground
  during system key selection. A new unlock invalidates the previous ticket.
  Even if the close request fails, access ends five minutes after sign-in.
- Enter one ID and check access before changing it. A reviewed target expires
  after at most three minutes. Each challenge lasts at most two minutes and
  is consumed by a single verification attempt. A failed signature locks
  the panel. The server checks the account and key again in the transaction
  that applies the change.
- The service permits ten challenges, announcement reviews or account lookups
  per minute. Viewing sections and paging through lists share a separate limit
  of 30 requests per minute. The owner can make ten account changes in a rolling
  24-hour period, including at most three restrictions. The private target
  profile retains the last 20 changes.
  Deleting the account retires its ID and removes that profile.
- Manual Orbit grants the same features without a purchase, including
  ad removal on Android. Set or extend a term up to 36,500 days of 24 hours each.
  The term begins immediately unless a paid subscription is active. In that case
  `manualStartedAt` tracks the paid expiry and `entitlements.manualPremiumUntil`
  includes the remaining grant. Renewals move both dates forward. An early
  refund releases the remaining time when paid access ends. Lifetime access
  begins immediately. Granting or revoking Orbit leaves store billing, trials,
  recognition usage and independent recognition grants unchanged.
- The assistant and schedule recognition have separate controls for unlimited
  personal use and 1–10 extra attempts per daily window for 24 hours.
  Recognition grants cover both account and installation limits. Earlier
  grants and the recognition CLI apply only to recognition. Revocation
  preserves regular usage. Project budgets and abuse controls still apply.
  Deploy `manageAccountAccess`, `taskAssistant` and `recognizeSchedule` with
  the updated clients. They refresh balances when `account_security.quotaRevision`
  changes without invalidating the Orbit lease.
- For abuse or a security risk, a reversible 24-hour restriction pauses
  cloud schedule and global settings writes, new shares, file uploads and
  cloud recognition for the account. Existing public links remain active.
  Sign-in, reading data, local use, session controls and self-deletion stay
  available. The affected user sees the expiry and contact address in
  Account settings. Review appeals and restore access promptly when warranted.
- There is no account listing, content inspection, bulk operation, account
  deletion, transfer of ownership, billing, or promotion of another user.
  Use these controls for support and abuse prevention only. Do not use
  manual grants to sell digital benefits outside store billing.
- Describe the role-gated feature and native authentication in store review notes.
  Provide reviewers an isolated test environment with the necessary access
  or an approved demonstration. Keep production owner access private.
  Review [Apple's guidelines](https://developer.apple.com/app-store/review/guidelines/),
  [Google Play app access](https://support.google.com/googleplay/android-developer/answer/9859455)
  and [Google Play payments](https://support.google.com/googleplay/android-developer/answer/9858738)
  before release.

## Optional schedule recognition

Development builds offer local reading on Android, iOS and web by default.
Release builds hide recognition unless `EXPO_PUBLIC_SCHEDULE_RECOGNITION`
is set to `local` (device only), `web` (device and cloud in the web app only)
or `true` (device and cloud across platforms). Set it to
`false` to hide both. Cloud mode on web needs a nonempty
`EXPO_PUBLIC_RECOGNITION_RECAPTCHA_KEY`. Reload after changes.

Install development dependencies for the build and run
`node scripts/prepare-recognition.cjs` after editing the worker or its
dependencies. Postinstall prepares the web worker, native worker source
and packaged PDFium and Tesseract data. Use a modern browser or native
WebView with WebAssembly, workers and OffscreenCanvas. Local reading
handles printed Ukrainian and English without cloud moderation or upload.
Files stay on the device. Confirmed schedules follow account sync settings.
Check dates, merged cells, instructors and links before importing.
Dated schedules repeat. If end times are missing, review the class duration.
Switching to cloud recognition requires explicit consent for each request,
including selected fragments. Up to three previous results can be reused
while the picker is open. Closing the picker clears the cache.

For local `planitflow-dev` builds, run `npx expo start` or `npm run dev-start` with the Dev
Firebase environment. Local Dev enables both AI features when their flags
are unset. Explicit `false` and recognition's `local` mode still apply.
Connect an authorized Android device to ADB before starting Metro.
Physical iPhones use App Attest. Hosted web builds use reCAPTCHA Enterprise.

Localhost web, the iOS simulator and Android over ADB reverse can use Metro
for App Check. Metro prepares the registration at startup on the selected
port. If Firebase CLI needs sign-in, complete it in the browser opened by
the interactive terminal. The Firebase CLI account needs
permission to list and create debug tokens for the Dev web app. Metro keeps
the debug secret in `~/.planit/` and exchanges it for a fresh App Check
token per request over loopback. Never share that file or add it to Expo
variables. To retire a workstation, revoke its PlanIt Metro token under
the Dev web app in Firebase Console and remove its local file.
An existing SDK registration still works without Metro's token service.
For Android without ADB, register the SDK debug token from logcat in
the Dev Android app. Never register debug tokens in production.

Keep cloud recognition disabled until the following checks pass in the target project.
Use `planitflow-dev` and synthetic schedules first. No API key belongs in Expo,
Firebase Hosting, a checkout, a screenshot or a client log.

1. Register [Firebase App Check](https://firebase.google.com/docs/app-check/custom-resource-backend)
   for the signed Android app (Play Integrity), iOS app (App Attest in
   both Firebase projects) and web app
   (reCAPTCHA Enterprise, restricted to the app domains). Give the function's
   runtime identity the Firebase App Check Token Verifier role for replay
   protection. Never register a debug token in production. This HTTP handler
   enforces verification itself. Keep existing Auth, Firestore and Storage clients
   in mind before changing project-wide enforcement.
2. Use a restricted OpenAI project key with access to Responses (`gpt-6-luna`)
   and Moderations (`omni-moderation-latest`). Store it in Firebase Secret
   Manager as `DEV_RECOGNITION_KEY` for development or `RECOGNITION_KEY` for
   production. Store a separate high-entropy random HMAC key as
   `DEV_RECOGNITION_SALT` or `RECOGNITION_SALT` respectively. The runtime
   must be able to read both. Configure spending alerts and provider rate limits separately.
   Set `PLANIT_RECOGNITION_ENABLED=true` in both the deployment environment
   during function discovery and the target project's Functions runtime
   environment. Only enabled deployments bind the secrets.
   The default OpenAI endpoint is global. Use `PLANIT_RECOGNITION_REGION=eu`
   only after confirming project eligibility and model support for all calls.
   An unavailable regional service fails without a global fallback. Redeploy
   `recognizeSchedule` after rotation. In development the function runs as
   `planit-recognition@planitflow-dev.iam.gserviceaccount.com` with access to
   the development secrets, App Check verification, user lookup and the
   Firestore reads and writes needed for quota checks.
3. Deploy and verify the Firestore rules and indexes, including TTL on
   `_internalRecognition.expiresAt`. Confirm clients cannot read or write this
   collection. Deploy `recognizeSchedule` to `europe-west1` with Node 22 and
   optional dependencies enabled for sharp. The admin-only Firestore document
   `_internalRecognition/settings` must contain the boolean `enabled: true`.
   Set it to false to stop new reservations without redeploying. In-flight
   processing may finish. A missing document also disables recognition.
4. Set `EXPO_PUBLIC_RECOGNITION_RECAPTCHA_KEY` to the web site key and
   `EXPO_PUBLIC_SCHEDULE_RECOGNITION=true` for the target build. Rebuild both
   native clients for App Check. Test a signed Play test-track install, a real
   iPhone and the hosted web origin. Check camera denial, file selection,
   cancellation before sending, consent on retry, guest and verified sign-in,
   ambiguous cycles, partial fields, unrelated uploads, reports, quotas and
   revocation of the server switch. Compare the extracted times and weeks with
   the source. Verify a draft never syncs before explicit confirmation.

### Limits and incident response

Each request accepts up to five still images or one PDF or DOCX, at most
15 MiB in total. Images are limited to 32 megapixels each. PDFs have a ten-page
limit. Word processing is limited to the document body, 16,000 characters,
five embedded pictures, 256 archive entries and 32 MiB uncompressed. Ask users
to export complex Word layouts to PDF. The endpoint accepts no user prompt,
remote URL or tool request.
The function checks each page or picture separately before sending the
complete set for one extraction. A verified inline moderation result covers
the output. Missing checks or corrected labels require a separate moderation
request. The model receives rendered PDF pages and, when available, numeric
cell positions. The original PDF and its annotation targets stay out of
provider requests. Text from DOCX files is filtered for common contact
patterns. Photos and visible page text can still contain personal data.
PDFium separately reads clickable meeting links behind printed labels.
After moderation, the function matches supported HTTPS targets to classes
by subject and available weekday, slot and time. The converter never opens
the links. Hidden URLs and meeting passwords stay out of the model requests.
Conflicting or ambiguous matches need manual review. Scans without PDF
annotations still require a visibly printed URL.
For English and Ukrainian PlanIt grids, the converter also reads numeric
totals from the PDF section headers. The review compares those totals
with class occurrences across the cycle when there are no separate groups.
It flags differences without adding classes.

Firestore reserves attempts before conversion. Confirmed service errors
refund the account and device once, within the matching window. Invalid or
unreadable input still counts. Network and project limits are unchanged. The same transaction records a keyed digest of the App Check token
to prevent a second upload while replay detection propagates. The digest
expires with the receipts. Each counter has a 24-hour window starting at
its first reservation.
Guests get three attempts per installation. Verified accounts get ten on
Free or twenty with active Orbit. The shared installation counter uses the
current account's cap, or ten for guests. Changing plans keeps both counters
and their reset times. The shared caps are thirty per network IP and two
hundred per project.
Only one request per account or installation can run
at once. Clearing app data resets the installation ID. Shared IPs can affect
several users. Rotating the HMAC key changes the pseudonymous counter and
report IDs. Rotating the OpenAI key preserves them.

The picker's `quota` action uses App Check and the same identity checks as
uploads. It sends only the action and installation ID in the body. It never
reserves an attempt, uploads content or contacts OpenAI. `quota.used` and
`quota.limit` describe the current personal window. A null limit indicates
unlimited personal access. `resetAt` is in epoch milliseconds or null before
the first attempt. A tighter device cap appears separately. Uploads return the
updated usage even after processing errors. A cached result, a report or
on-device reading costs no attempt.

The project reserves 50,000 microdollars before each request. Set integer
`dailyLimitMicros` in `_internalRecognition/settings` to change the default
500,000 microdollars ($0.50 per 24-hour project window). A request is
blocked if its full reservation would exceed the remaining allowance.
Token usage replaces the reservation on completion. An unknown provider
charge keeps the full reservation. Check rates in `usage.js` before
changing models. These are estimates of OpenAI usage. These controls limit model calls. They cannot bound all ingress, verification
or database costs. Monitor requests, errors, latency, provider spend and quota
exhaustion. Check the observed client IP behind the production proxy.

Review `_internalRecognition` receipts where `reported == true` at least daily.
They contain a flag, consent metadata and token usage when available, with no document or draft. Counters and
receipts become eligible for TTL deletion after 48 hours. Investigate patterns
with synthetic examples and disable recognition during unsafe behavior.
Never log bodies, tokens, unfiltered model output or file names.

### Release review

- Publish the matching English and Ukrainian legal pages and verify the links
  in the app. Check the actual agreements, processors, retention, transfers,
  legal bases, rights handling, children's access and need for an impact
  assessment under the [GDPR](https://eur-lex.europa.eu/eli/reg/2016/679/oj/eng).
  The age switch is self-declaration only. Keep this pilot restricted to adults
  until the audience, age controls and any parental consent flow are reviewed.
- Verify [OpenAI data controls](https://developers.openai.com/api/docs/guides/your-data)
  for both endpoints. `store: false` still allows abuse monitoring. The default
  API endpoint does not establish EU-only processing. Verify cloud access log
  retention separately. Revisit the consent version in the client and handler
  if the provider or purposes change.
- Complete [App Privacy](https://developer.apple.com/app-store/app-privacy-details/)
  and [Google Play Data safety](https://support.google.com/googleplay/android-developer/answer/10787469?hl=en)
  against actual traffic and SDK behavior, including optional files, identifiers,
  verification and ephemeral processing. Review the target audience and age
  ratings. Inspect the final merged Android manifest and iOS privacy manifests.
  Provide reviewers with a sample timetable, instructions for manual entry,
  the consent screen, correction and reporting steps. Check the web disclosure
  and reCAPTCHA behavior with optional analytics disabled.
