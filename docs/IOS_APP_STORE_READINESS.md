# Готовність PlanIt до першої збірки в TestFlight та релізу в App Store (iOS v1.0)

> Аудит і підготовку виконано в актуальному локальному checkout **`D:\GitHub\ArtomkDev\PlanIt`** зі збереженням усіх локальних змін користувача.
> Обсяг iOS v1.0: **без AdMob на iOS** (реклама на Android без змін), **iPhone-only (`supportsTablet: false`)**, перша збірка в TestFlight — **без деплою у production Firebase (`planit-hub`)**.

---

## Вердикти

### 1. Готовність до першої внутрішньої збірки TestFlight (без деплою у production Firebase): **КОД, КОНФІГ ТА EAS `preview` ГОТОВІ (чекає лише на оплату Apple Developer і реальну хмарну збірку)**

У репозиторії та середовищі EAS **`preview`** усе підготовлено для першої тестової збірки на реальний iPhone без будь-яких змін у `production` і `planit-hub`:
- Профіль `testflight` у [eas.json](file:///D:/GitHub/ArtomkDev/PlanIt/eas.json) явно прив’язаний до середовища EAS **`"environment": "preview"`** та окремого каналу OTA **`"channel": "ios-testflight"`** (повністю ізольовано від продакшн Android і старого каналу `preview`), `distribution: "store"`, `ios.buildConfiguration: "Release"`, `ios.env.USE_FRAMEWORKS: "static"`.
- У EAS середовищі **`preview`** підключено 8 змінних `planitflow-dev` (`envs=[preview]`) і завантажено файловий секрет `GOOGLE_SERVICE_INFO_PLIST` (`file`, `SECRET`, `envs=[preview]`). Старі спільні змінні відв’язано лише від `preview` — їхні значення та прив’язки до `production` і `development` залишилися без змін. `GOOGLE_SERVICES_JSON` для Android не змінювався.
- AdMob на iOS повністю вимкнено в JS, Expo-конфігу й нативному CocoaPods autolinking ([react-native.config.js](file:///D:/GitHub/ArtomkDev/PlanIt/react-native.config.js)); `supportsTablet: false`; Android-конфігурацію та локальні правки не зачеплено.
- [app.config.js](file:///D:/GitHub/ArtomkDev/PlanIt/app.config.js) перевіряє відповідність `PROJECT_ID` і `BUNDLE_ID=com.artomk.planit` у `GoogleService-Info.plist` лише для активної платформи; [scripts/eas-build-pre-install.cjs](file:///D:/GitHub/ArtomkDev/PlanIt/scripts/eas-build-pre-install.cjs) на iOS копіює тільки `GOOGLE_SERVICE_INFO_PLIST`.

> **Важливе обмеження локальної перевірки:** Expo не передає файлові секрети (`visibility: secret`) локальному EAS CLI ([документація Expo](https://docs.expo.dev/eas/environment-variables/usage/)). Окремо підтверджено наявність `GOOGLE_SERVICE_INFO_PLIST` у EAS `preview` (`file`, `SECRET`, `envs=[preview]`) і валідність локального `GoogleService-Info.dev.plist`, але **фактична підстановка цього файлу на macOS-воркері перевіряється лише під час реальної хмарної збірки EAS**.

**Що залишилося до першого `eas build --profile testflight`:**
1. Оплатити й активувати **Apple Developer Program**.
2. Створити App ID `com.artomk.planit` в Apple Developer Portal і запис застосунку в App Store Connect.

### 2. Готовність до подачі в App Review: **НЕ ГОТОВО**

Після першого внутрішнього TestFlight (на `planitflow-dev`) для подачі в App Review ще потрібно:
1. Перевірити Sign in with Apple та видалення акаунта з відкликанням Apple-токена на тестових даних у `planitflow-dev` (`--project dev`).
2. Пройти чекліст безпеки для продакшн Firebase (`planit-hub`, яким уже користується Android), задеплоїти потрібні Functions/rules та оновити EAS середовище **`production`** (`planit-hub` + `GoogleService-Info.plist`).
3. Зібрати фінальний продакшн-білд (`--profile production`), перевірити на iPhone, заповнити App Store Connect (App Privacy без реклами, рейтинг 4+, скриншоти iPhone 6.9", тестовий акаунт, нотатки рев’юера).

---

## Зафіксований стан checkout і фактична перевірка EAS

| Параметр | Фактичний результат |
| --- | --- |
| Репозиторій / гілка / HEAD | `D:\GitHub\ArtomkDev\PlanIt`, `main...origin/main [ahead 1]`, коміт `78f6c29` |
| Версії | `planit@0.2.7`, `expo@57.0.34`, `react-native@0.86.3`, `react@19.2.3`, `com.artomk.planit` |
| `npx.cmd --yes eas-cli@latest whoami` | Увійдено як `artomk` (`EXIT:0`) |
| `npx.cmd --yes eas-cli@latest env:list` (`preview`) | `count=10`: 8 рядкових змінних `planitflow-dev` (`envs=[preview]`: `EXPO_PUBLIC_FIREBASE_PROJECT_ID=planitflow-dev`, `AUTH_DOMAIN=planitflow-dev.firebaseapp.com`, `AUTH_LINK_DOMAIN=planitflow-dev.firebaseapp.com` тощо) + файловий секрет `GOOGLE_SERVICE_INFO_PLIST` (`file`, `SECRET`, `envs=[preview]`) + незмінений `GOOGLE_SERVICES_JSON` (`envs=[production, preview, development]`) |
| `npx.cmd --yes eas-cli@latest env:list` (`production`, `development`) | Без змін (`count=9` у кожному, ті самі ID і значення, `envs=[production, development]` для 8 змінних + `GOOGLE_SERVICES_JSON` без змін) |
| `npx.cmd --yes eas-cli@latest config --platform ios --profile testflight` *(з `EAS_BUILD_PLATFORM=ios` і локальним шляхом `.dev.plist`, але всі `EXPO_PUBLIC_*` — живі з EAS `preview`)* | **PASS (`EXIT:0`)**: підхоплено всі 8 змінних `preview` (`planitflow-dev`) і 4 змінні `testflight` (`USE_FRAMEWORKS`, `EXPO_PUBLIC_FORCE_TEST_ADS` тощо); `bundleIdentifier: com.artomk.planit`, `supportsTablet: false`, `applinks:planitflow-dev.firebaseapp.com`, `useFrameworks: static`, `withoutAdIdSupport: true` |
| Локальна перевірка `GoogleService-Info.dev.plist` (`planitflow-dev`) | `BUNDLE_ID=com.artomk.planit`, `PROJECT_ID=planitflow-dev`, `STORAGE_BUCKET` і `GCM_SENDER_ID` збігаються з `.env.development`, `REVERSED_CLIENT_ID` і `GOOGLE_APP_ID` валідні |
| Локальна перевірка `GoogleService-Info.plist` (`planit-hub`) | `BUNDLE_ID=com.artomk.planit`, `PROJECT_ID=planit-hub`, `STORAGE_BUCKET` і `GCM_SENDER_ID` збігаються з `.env`, `REVERSED_CLIENT_ID` і `GOOGLE_APP_ID` валідні |

---

## Змінні та файли, які треба додати або оновити в EAS (без значень секретів)

> **Важливо:** у EAS зараз старі змінні `errn-cacb3` прив’язані одразу до `production, preview, development`. Не перезаписуй `production` значеннями dev — **розділи скоупи**: `preview` окремо для `planitflow-dev`, а `production` пізніше окремо для `planit-hub`.

### A. Стан змінних для `--profile testflight` (EAS середовище `preview` → `planitflow-dev`) — **ВИКОНАНО**
У середовищі **`preview`** уже налаштовано:
1. **Файловий секрет (`Type: File`, `Visibility: SECRET`, `envs=[preview]`):**
   - `GOOGLE_SERVICE_INFO_PLIST` ← завантажено з локального **`GoogleService-Info.dev.plist`** (`PROJECT_ID=planitflow-dev`, `BUNDLE_ID=com.artomk.planit`). *(Фактична підстановка файлу на воркері перевіряється під час реальної хмарної збірки EAS.)*
2. **Рядкові змінні (`Type: String`, `Visibility: PUBLIC`, `envs=[preview]`):**
   - `EXPO_PUBLIC_FIREBASE_PROJECT_ID` (`planitflow-dev`)
   - `EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN` (`planitflow-dev.firebaseapp.com`)
   - `EXPO_PUBLIC_FIREBASE_AUTH_LINK_DOMAIN` (`planitflow-dev.firebaseapp.com`)
   - `EXPO_PUBLIC_FIREBASE_API_KEY`
   - `EXPO_PUBLIC_FIREBASE_APP_ID`
   - `EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET`
   - `EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID`
   - `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID`
3. **Застереження для хмарного Android `preview`:** `GOOGLE_SERVICES_JSON` цього разу не змінювався (залишився спільним для `production, preview, development`). Перед наступною **хмарною** Android-збіркою `--profile preview` потрібно буде окремо перевірити й узгодити `GOOGLE_SERVICES_JSON` у `preview` з `planitflow-dev`. Локальних Android-збірок (`build:aab`, `build:apk`, `build:dev`) і `production` це не стосується.

### B. Пізніше, коли дійдеш до релізної збірки `--profile production` (EAS середовище `production` → `planit-hub`)
Окремо для **`production`** (не робити до проходження чекліста безпеки нижче):
- `GOOGLE_SERVICE_INFO_PLIST` *(Type: File, Secret, лише `production`)* ← локальний **`GoogleService-Info.plist`** (`planit-hub`).
- Оновити всі `EXPO_PUBLIC_FIREBASE_*` (у т.ч. додати `EXPO_PUBLIC_FIREBASE_AUTH_LINK_DOMAIN` = `planit-hub.firebaseapp.com`) та `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` на значення `planit-hub` із локального `.env`.
- Перевірити, що Android-файл `GOOGLE_SERVICES_JSON` у `production` також відповідає `planit-hub`, а не старому `errn-cacb3` (це критично лише для майбутніх EAS-збірок Android; локальні `scripts/build-aab.ps1` читають локальний `google-services.json`).

---

## Зведена таблиця проблем і статусів

| Пріоритет | Проблема | Доказ (`файл:рядок` або команда) | Виправлення | Статус перевірки |
| --- | --- | --- | --- | --- |
| **P0 (EAS Env)** | У EAS `preview` були застарілі змінні `errn-cacb3` і відсутні `GOOGLE_SERVICE_INFO_PLIST` та `EXPO_PUBLIC_FIREBASE_AUTH_LINK_DOMAIN` | `eas env:list --environment preview` (до змін) | Старі спільні змінні відв’язано лише від `preview` (`production`/`development` без змін); у `preview` додано 8 змінних `planitflow-dev` і файловий секрет `GOOGLE_SERVICE_INFO_PLIST` (`GoogleService-Info.dev.plist`); `GOOGLE_SERVICES_JSON` не чіпали | **Виправлено в EAS `preview`; `eas config` з живими змінними `preview` → `EXIT:0`. Підстановка файлу `GOOGLE_SERVICE_INFO_PLIST` на воркері ще НЕ перевірена (тільки під час реальної хмарної збірки). Хмарний Android `preview` потребуватиме окремої перевірки `GOOGLE_SERVICES_JSON`** |
| **P0 (EAS Profile)** | Профіль `testflight` не задавав явне `"environment"` і використовував спільний канал | `eas.json:20-34` | Встановлено `"environment": "preview"`, `"channel": "ios-testflight"` для `testflight`; `"environment": "preview"` для `ios-simulator` і `preview`; `"environment": "production"` для `production` | **Виправлено; `eas config` прийняв схему, `iosAppStoreCompliance.test.cjs` → `PASS`** |
| **P0 (Firebase Guard)** | `app.config.js` перевіряв `PROJECT_ID` для обох платформ одночасно (навіть на iOS чіпав Android `google-services.json`) і не перевіряв `BUNDLE_ID` у plist | `app.config.js:40-54` (до правки) | Перевірка розділена за `activeBuildPlatform`, додано перевірку `BUNDLE_ID === 'com.artomk.planit'` для iOS plist | **Виправлено; симуляція `testflight` (`planitflow-dev` + `GoogleService-Info.dev.plist`) → `EXIT:0`; симуляція `errn-cacb3` → очікуваний `EXIT:1`** |
| **P0 (Build)** | Відсутні `ios.useFrameworks: "static"`, `forceStaticLinking`, платформний `eas-build-pre-install`, `ITSAppUsesNonExemptEncryption: false` | `app.config.js`, `package.json:40`, `eas.json` (до аудиту) | Виправлено в `app.config.js`, `eas.json`, `scripts/eas-build-pre-install.cjs` | **Виправлено локально (`expo config --type introspect` → `EXIT:0`). Реальний `pod install` / Xcode archive на EAS ще НЕ запускались** |
| **P0 (v1.0 Scope)** | AdMob і `supportsTablet: true` блокували iOS без iOS AdMob ID та вимагали iPad-скриншотів | `app.config.js`, `src/config/ads.js`, `react-native-google-mobile-ads` autolinking | AdMob повністю вимкнено на iOS (у т.ч. `react-native.config.js`), `supportsTablet: false`; Android не зачеплено | **Виправлено; підтверджено `autolinking`, `expo config --type introspect`, `expo export --platform ios` і `adMobCompliance.test.cjs` (`PASS`)** |
| **P1 (Review — 5.1.2(i), 2.5.4)** | `FirebaseAnalytics/IdentitySupport` (IDFA) і невикористаний `UIBackgroundModes: ["fetch"]` | `RNFBAnalytics.podspec:49-56`, `expo-task-manager/plugin/build/withTaskManager.js:10-11` | `@react-native-firebase/analytics` з `withoutAdIdSupport: true` + `plugins/withIosAppStoreCompliance.js` | **Виправлено локально (`UIBackgroundModes: undefined`). Підтвердити у лозі `pod install` на EAS** |
| **P0 (App Review — 4.8, 5.1.1(v))** | Sign in with Apple та серверне видалення/відкликання токена не перевірені на iPhone і не розгорнуті на `planit-hub` | `src/auth/authServices.js:636-735`, `functions/src/index.js:620-672`, `functions/src/accountDeletion.js` | Спершу протестувати повний цикл на тестовому `planitflow-dev` (див. секцію нижче), потім пройти чекліст безпеки перед будь-яким деплоєм у `planit-hub` | **Відкрито (не блокує першу тестову збірку TestFlight для гостьового/офлайн тесту)** |
| **P1 (UX — 4.8)** | Кнопка Apple `CONTINUE` поруч із Google (`flex: 1`) на 375 pt iPhone у UK/EN | `src/auth/components/SocialAuthButtons.jsx:205,253-265` | Перевірити візуально на реальному iPhone у TestFlight | **Не перевірено на iPhone** |
| **P2 (Не блокери TestFlight)** | APNs (для віддалених login-push) і AASA (`/.well-known/apple-app-site-association` на `app.planitflow.com`) | `src/services/notificationService.js:213-232,851-934`, `app.config.js:143-146` | **Не блокують першу збірку TestFlight**: локальні нагадування працюють без APNs, а імпорт за кодом і `planit://share/<CODE>` працюють без AASA | **Зафіксовано як post-TestFlight кроки** |

---

## Порядок дій з Windows після активації Apple Developer (перша збірка TestFlight без деплою у production Firebase)

### Крок 1. Перевірити конфіг `testflight` локально з Windows (без витрати квоти)
> **Примітка для Windows:** оскільки в робочій теці локально лежать ігноровані Git файли `planit-hub` (`google-services.json` і `GoogleService-Info.plist`), а Expo не передає файловий секрет `GOOGLE_SERVICE_INFO_PLIST` локальному CLI, для локального пре-читання конфігу в PowerShell тимчасово задайте `EAS_BUILD_PLATFORM` і шлях до `.dev.plist` (на хмарному macOS-воркері EAS підставляє їх автоматично):

```powershell
$env:EAS_BUILD_PLATFORM="ios"
$env:GOOGLE_SERVICE_INFO_PLIST="./GoogleService-Info.dev.plist"
npx.cmd eas-cli@latest config --platform ios --profile testflight
```
Очікуваний результат: код `0`, `bundleIdentifier: "com.artomk.planit"`, `supportsTablet: false`, `applinks:planitflow-dev.firebaseapp.com`.

### Крок 2. Одноразове налаштування в Apple Developer Portal та App Store Connect (у браузері)
1. У **Apple Developer Portal → Identifiers** створити App ID `com.artomk.planit` із capabilities: **Sign in with Apple**, **Associated Domains**, **Push Notifications** *(для `aps-environment`; APNs-ключ можна не додавати на цьому етапі)*.
2. У **App Store Connect → My Apps** створити iOS-застосунок **PlanIt** із Bundle ID `com.artomk.planit`.

### Крок 3. Зібрати iOS через профіль `testflight`
```powershell
npm.cmd run test:release
$env:EAS_BUILD_PLATFORM="ios"
$env:GOOGLE_SERVICE_INFO_PLIST="./GoogleService-Info.dev.plist"
npx.cmd eas-cli@latest build --platform ios --profile testflight
Remove-Item Env:EAS_BUILD_PLATFORM, Env:GOOGLE_SERVICE_INFO_PLIST -ErrorAction SilentlyContinue
```
- EAS попросить увійти в Apple Developer і автоматично створить Distribution Certificate + Provisioning Profile.
- У лозі збірки перевір:
  1. `scripts/eas-build-pre-install.cjs` скопіював `GoogleService-Info.plist` (Android `google-services.json` не копіювався).
  2. У `pod install` присутній `[Expo] Disabling USE_FRAMEWORKS for modules ... RNFBApp, RNFBAnalytics, RNFBCrashlytics` та `$RNFirebaseAnalyticsWithoutAdIdSupport = true`, а `RNGoogleMobileAds` **відсутній**.
  3. Запиши точний **`Build ID`** (UUID з виводу команди та посилання на збірку в EAS).

### Крок 4. Вручну вибрати саме цей білд для завантаження в App Store Connect (**не `--latest`**)
Варіант А — передати точний `Build ID` із кроку 3 (найнадійніше):
```powershell
npx.cmd eas-cli@latest submit --platform ios --id <BUILD_ID>
```
Варіант Б — інтерактивний ручний вибір зі списку:
```powershell
npx.cmd eas-cli@latest submit --platform ios
```
*(У меню вибери **Select a build from EAS** і вручну познач саме щойно зібраний `testflight`-білд).*

### Крок 5. Встановити через внутрішній TestFlight на iPhone і перевірити базовий контур
У App Store Connect → **TestFlight → Internal Testing** дочекайся статусу **Ready to Test** (перевір, що Apple не надіслав лист ITMS-91053 / ITMS-91061 щодо privacy manifest / підписів SDK), встанови білд на реальний iPhone через застосунок TestFlight і перевір:

| # | Сценарій | Кроки на iPhone | Очікуваний результат |
| --- | --- | --- | --- |
| 1 | **Гостьовий режим** | Чисте встановлення → прийняти умови → «Продовжити без акаунта». Створити 1 розклад, 2–3 заняття, 1 завдання. | Головний екран працює без зависань, банерів AdMob і діалогів UMP немає. |
| 2 | **Офлайн-розклад** | Увімкнути **Режим польоту**, примусово закрити застосунок (свайп вгору), відкрити знову й відредагувати заняття. | Застосунок відкривається без помилок мережі, усі створені заняття й завдання збережені й редагуються офлайн. |
| 3 | **Локальні нагадування** | Надати системний дозвіл iOS Notifications, задати нагадування на заняття через 2–3 хв, згорнути застосунок. | Нагадування приходить вчасно зі звуком/банером і при тапі відкриває потрібне заняття *(працює повністю локально, без APNs)*. |
| 4 | **Візуальна перевірка екрана входу** | Вийти з гостьового режиму на екран входу, перемкнути мову EN ↔ UK і світлу/темну теми. | Нативна кнопка Apple `CONTINUE` і кнопка Google не обрізають текст і не накладаються на 375–393 pt екрані. |

---

## Окрема перевірка: Sign in with Apple та видалення акаунта на тестових даних (`planitflow-dev`)

Оскільки профіль `testflight` підключений до `preview` (`planitflow-dev`), ти можеш повністю перевірити Sign in with Apple і видалення акаунта **на тій самій внутрішній TestFlight-збірці**, не торкаючись `planit-hub`!

1. **У Apple Developer Portal → Keys**: створити ключ **Sign in with Apple** (завантажити `.p8`, записати **Key ID** і **Team ID**).
2. **У Firebase Console проєкту `planitflow-dev` (DEV, не prod!)**:
   - *Authentication → Sign-in method* → увімкнути **Apple**.
   - *Project Settings → Your apps → iOS (`com.artomk.planit`)* → вписати **Team ID**.
3. **Задати 4 секрети Apple і задеплоїти Functions/rules у `dev` (`planitflow-dev`)**:
   ```powershell
   npx.cmd --yes --package=firebase-tools@15.34.1 firebase functions:secrets:set APPLE_CLIENT_ID --project dev
   npx.cmd --yes --package=firebase-tools@15.34.1 firebase functions:secrets:set APPLE_KEY_ID --project dev
   npx.cmd --yes --package=firebase-tools@15.34.1 firebase functions:secrets:set APPLE_PRIVATE_KEY --project dev
   npx.cmd --yes --package=firebase-tools@15.34.1 firebase functions:secrets:set APPLE_TEAM_ID --project dev

   npm.cmd --prefix functions ci
   npx.cmd --yes --package=firebase-tools@15.34.1 firebase deploy --project dev --only "functions:revokeAppleAuthorization,functions:completeAccountDeletion,firestore:rules,storage"
   ```
   *(Для `APPLE_CLIENT_ID` значення — `com.artomk.planit`; на першому деплої `storage.rules` підтвердити IAM-зв’язок Storage ↔ Firestore, див. [docs/account-deletion.md](file:///D:/GitHub/ArtomkDev/PlanIt/docs/account-deletion.md)).*
4. **Перевірка на реальному iPhone (тестовий Apple-акаунт у `planitflow-dev`)**:
   - Увійти через **Sign in with Apple** (перевірити обидва режими: «Поділитися email» та «Сховати мій email» — переконатися, що `user.emailVerified` пропускає в головний інтерфейс).
   - Створити розклад, додати 1 фото-вкладення (завантажиться в Storage `planitflow-dev`) і 1 спільний розклад за кодом.
   - Перейти в `Налаштування → Акаунт → Видалити акаунт` → пройти реавтентифікацію Apple → підтвердити видалення.
   - **Перевірити 4 речі:**
     1. У застосунку: локальний кеш очищено, виконано вихід на екран входу, повторний запуск не відновлює старі дані.
     2. У Firebase Console `planitflow-dev`: видалено `users/{uid}`, об’єкти в `users/{uid}/attachments/`, документи у `shared_schedules` / `public_shared_schedules` та запис в Authentication; у `deleted_accounts/{uid}` з’явився `completedAt`.
     3. У логах `revokeAppleAuthorization`: HTTP `204` без помилок і без витоку токенів/ключів.
     4. На iPhone (`Налаштування → Apple ID → Вхід і безпека → Вхід з Apple`): авторизацію PlanIt відкликано.

---

## Що обов’язково перевірити ПЕРЕД будь-якими змінами у production Firebase (`planit-hub`), яким уже користується Android

1. **Прогнати локальні тести правил безпеки на емуляторі:**
   ```powershell
   npm.cmd run test:rules
   ```
   Переконатися, що всі зміни в `firestore.rules` і `storage.rules` не ламають читання/запис для вже встановлених Android-клієнтів (у т.ч. старішого клієнтського шляху видалення без `serverManaged`, який явно збережено в `docs/account-deletion.md`).
2. **Перевірити дифи перед деплоєм у `prod`:**
   - `git diff -- firestore.rules storage.rules firestore.indexes.json functions/` — переконатися, що немає незавершених або випадкових правок.
   - Прочитати вимоги щодо TTL-індексів у `firestore.indexes.json` (див. `docs/FIREBASE_ENVIRONMENTS.md:59-60`) перед їх застосуванням.
3. **Не змінювати існуючі Android-налаштування у `planit-hub`:**
   - Увімкнення провайдера **Apple** в Firebase Authentication (`planit-hub`) не повинно змінювати провайдери Email/Password і Google Sign-In або SHA-1/SHA-256 відбитки Android-застосунку.
   - Не змінювати `SMTP_APP_PASSWORD` та робочі налаштування поштових функцій.
4. **Пройти повний тест на `planitflow-dev` (`--project dev`) до першого деплою у `prod`:**
   - Перевірити і iPhone (Apple Sign-In + видалення), і Android dev-клієнт (синхронізація, віджет, вкладення) проти `planitflow-dev`.
5. **Окремо перевірити IAM Storage ↔ Firestore у `planit-hub`:**
   - При першому деплої `storage.rules` із `firestore.exists()` підтвердити запит Firebase щодо сервіс-агента Storage, а одразу після деплою перевірити завантаження/відкриття вкладення на реальному продакшн Android-пристрої.
6. **Перед фінальною iOS-збіркою `--profile production`:**
   - Оновити EAS середовище **`production`** на `planit-hub` + `GoogleService-Info.plist` (переконатися, що `GOOGLE_SERVICES_JSON` для Android у `production` також відповідає `planit-hub`).
   - Перевірити `npx.cmd eas-cli@latest config --platform ios --profile production` та `npm.cmd run test:release`.

---

## Окремі примітки: APNs, AASA та App Store Connect (після першого TestFlight)

- **APNs (не блокер першої збірки):** нагадування про заняття та щоденне зведення повністю локальні (`Notifications.scheduleNotificationAsync`). Віддалений Expo Push використовується лише для сповіщень про вхід на інші пристрої ([notificationService.js:851-934](file:///D:/GitHub/ArtomkDev/PlanIt/src/services/notificationService.js#L851-L934)), а помилка отримання токена безпечно перехоплюється ([notificationService.js:226-232](file:///D:/GitHub/ArtomkDev/PlanIt/src/services/notificationService.js#L226-L232)). APNs-ключ (`npx.cmd eas-cli@latest credentials --platform ios`) можна додати пізніше, коли знадобляться саме віддалені login-push на iOS.
- **AASA / Universal Links (не блокер першої збірки):** `planit://share/<CODE>` та імпорт за кодом або вставленим посиланням у модалці працюють без AASA. Файл `/.well-known/apple-app-site-association` на `app.planitflow.com` (з `<TEAM_ID>.com.artomk.planit` для `/share/*`) потрібен лише для прямого відкриття HTTPS-посилань у нативному застосунку замість Safari.
- **App Store Connect (для подачі в App Review після `production`-білду):**
  - **Privacy Policy URL:** `https://planitflow.com/en/wiki/privacy` *(UK: `https://planitflow.com/uk/wiki/privacy`)*; **Support URL:** `https://planitflow.com`.
  - **App Privacy (iOS v1.0 без AdMob):** `Tracking = No`, без `Advertising Data` / `Third-Party Advertising`. Вказати: Contact Info (Email, Name — Linked), User Content (Photos, Other — Linked), Identifiers (User ID — Linked, Device ID — Linked), Usage Data (Product Interaction — Not Linked), Diagnostics (Crash Data — Linked, бо `setCrashlyticsUser(uid)`), Coarse Location (IP через `ipify` / Analytics — Linked).
  - **Віковий рейтинг:** `4+` (не *Made for Kids*).
  - **Скриншоти:** лише iPhone 6.9" (5–6 екранів); iPad-скриншоти не потрібні (`supportsTablet: false`).
  - **Review Notes:** тестовий Email-акаунт на `planit-hub` + дійсний код спільного розкладу + опис Guest Mode, шляху видалення акаунта й відсутності реклами/трекінгу в iOS v1.0.

---

## Журнал локальних перевірок

| Команда | Результат | Деталі |
| --- | --- | --- |
| `npm.cmd run test:release` | **PASS** (`EXIT:0`) | `config:check` + `legal:check` + `locales:check` + `1359/1359` root tests + `functions check` + `59/59` functions tests + `expo install --check` |
| `EAS_BUILD_PLATFORM=ios EXPO_PUBLIC_FIREBASE_PROJECT_ID=planitflow-dev GOOGLE_SERVICE_INFO_PLIST=./GoogleService-Info.dev.plist EXPO_PUBLIC_FORCE_TEST_ADS=false EXPO_PUBLIC_ADMOB_IOS_APP_ID="" npx.cmd expo config --type introspect --json` | **PASS** (`EXIT:0`) | `bundleIdentifier: com.artomk.planit`, `supportsTablet: false`, `googleServicesFile: ./GoogleService-Info.dev.plist`, `gadKeys: []`, `UIBackgroundModes: undefined`, `ITSAppUsesNonExemptEncryption: false`, `useFrameworks: static`, `forceStaticLinking: ["RNFBApp","RNFBAnalytics","RNFBCrashlytics"]` |
| Симуляція `EXPO_PUBLIC_FIREBASE_PROJECT_ID=errn-cacb3` проти `GoogleService-Info.dev.plist` | **PASS (очікуваний захист `EXIT:1`)** | Кидає `./GoogleService-Info.dev.plist belongs to Firebase project "planitflow-dev", but EXPO_PUBLIC_FIREBASE_PROJECT_ID is "errn-cacb3".` |
| `EAS_BUILD_PLATFORM=ios GOOGLE_SERVICE_INFO_PLIST=./GoogleService-Info.dev.plist npx.cmd eas-cli@latest config --platform ios --profile testflight` | **PASS** (`EXIT:0`) | Усі 8 `EXPO_PUBLIC_*` підтягнуто наживо з EAS `preview` (`planitflow-dev`); `production` і `development` перевірено через `eas env:list` як незмінені; наявність файлового секрету `GOOGLE_SERVICE_INFO_PLIST` у `preview` і локальний `.dev.plist` перевірено окремо (підстановка на воркері — лише під час реальної хмарної збірки) |
| `npx.cmd expo-modules-autolinking react-native-config --platform ios` / `android` | **PASS** | `iOS has react-native-google-mobile-ads: false` (15), `Android: true` (17) |
| `EAS_BUILD_PLATFORM=ios EXPO_PUBLIC_FORCE_TEST_ADS=false EXPO_PUBLIC_ADMOB_IOS_APP_ID="" npx.cmd expo export --platform ios` | **PASS** (`EXIT:0`) | Hermes `.hbc` (`2611 modules`, ~10 MB), тимчасову теку видалено |
| `EAS_BUILD_PLATFORM=android EXPO_PUBLIC_FORCE_TEST_ADS=false npx.cmd expo config --type introspect --json` | **PASS** (`EXIT:0`) | Android AdMob `APPLICATION_ID` (prod) і `DELAY_APP_MEASUREMENT_INIT=true` без змін |
