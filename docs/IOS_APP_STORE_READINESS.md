# PlanIt iOS · TestFlight і App Store

Версія для iPhone використовує Firebase Analytics, Crashlytics і один неперсоналізований банер AdMob для безоплатного тарифу. PlanIt не запитує IDFA. iOS, Android і Web беруть версію з `package.json`. Номери збірок iOS і Android ведуться окремо. Поточні залежності — Expo `58.1.2`, React Native `0.88.2`, React `19.3.0`. TestFlight використовує Firebase `planit-hub`, EAS `production` і канал `ios-testflight`.

## Етап 1. Результат аудиту

| Контур | Результат |
| --- | --- |
| Sign in with Apple | iOS використовує nonce і підписаний ID token. Ім’я з першого входу додається лише в порожній профіль. Подальші входи не залежать від `fullName` чи `email` із нативної відповіді. `Root.jsx` і правила зберігають вимогу Firebase `emailVerified` / `email_verified`. Share My Email і Hide My Email мають пройти її на реальних акаунтах. |
| Екран входу й налаштування | Повноширинна системна кнопка Apple та Google однакової висоти на iOS. Є явна згода перед прив’язкою Apple або Google до акаунта, до якого вже прив’язано Apple. Firebase дозволяє відв’язування за наявності іншого способу входу. |
| Видалення | iOS передає свіжий authorization code до `revokeAppleAuthorization`. Web відкликає свіжий access token через Firebase Auth. Далі `completeAccountDeletion` прибирає хмарні дані. Коли Apple недоступний на пристрої, Android може підтвердити видалення прив’язаним паролем або Google і показує крок ручного відкликання в Apple Account. Якщо іншого способу входу немає, використовується Web або пристрій із доступним входом через Apple. |
| Google | Спільний нативний виклик конфігурує Google один раз. Перевірка Play Services виконується на Android. iOS SDK бере client ID із `GoogleService-Info.plist`, а Expo додає `REVERSED_CLIENT_ID` до URL schemes. Локальна інтроспекція підтвердила це для обох проєктів. Expo 58 SceneDelegate передає URL Expo AppDelegate subscribers, включно з Google. |
| iOS CNG | Swift-патч уже покриває шаблон Expo 58, де React Native стартує в SceneDelegate. У застосунку є privacy manifest із Required Reason APIs React Native, а CocoaPods агрегує причини залежностей. Зберігаються статичні frameworks, `withoutAdIdSupport: true`, `ITSAppUsesNonExemptEncryption: false`, увімкнено AdMob без запиту ATT, фоновий `fetch` вимкнено. |
| Дозволи та UI | Описи камери й фототеки є англійською та українською. Доступ до мікрофона для цього сценарію не запитується. Згадка віджета в налаштуваннях мови обмежена Android. Банер із Google Play у перегляді поширеного розкладу показується в Android-браузері. |
| Universal Links | На `app.planitflow.com` і в CDN Apple доступний AASA із записом для `com.artomk.planit`. Відкриття `/share/*` із Notes або Messages треба підтвердити на iPhone. Safari має показати вебперегляд, коли застосунок не встановлено. |
| APNs | Нагадування про заняття й щоденне зведення локальні. Сповіщення про вхід з іншого пристрою використовують Expo Push і потребують APNs-ключа. Додайте його до TestFlight для перевірки цієї функції. |

Локально пройшли `test:release` (1434 тести застосунку й 63 тести Functions), `test:rules` (14), `test:account-deletion` (20), `locales:check`, інтроспекція iOS обох конфігів і EAS `config` для `testflight`. На шаблоні Expo 58 згенеровано Swift з одним викликом `FirebaseApp.configure()`, privacy manifest, dev plist і локалізації дозволів. Autolinking підтвердив склад залежностей iOS та Android. AST-граф оновлено. Підпис, CocoaPods на EAS, фінальний архів, Apple OAuth, доставку на private-relay адреси й вигляд кнопок на iPhone ще має підтвердити Етап 2. [App Review Guidelines §4.8, §5.1.1(v)](https://developer.apple.com/app-store/review/guidelines/) · [Видалення акаунта](https://developer.apple.com/help/app-review/guideline-reference/5-1-1-account-deletion/) · [Ручне відкликання за відсутності токена](https://developer.apple.com/documentation/technotes/tn3194-handling-account-deletions-and-revoking-tokens-for-sign-in-with-apple) · [Кнопка Apple](https://developer.apple.com/design/human-interface-guidelines/sign-in-with-apple/) · [Expo privacy manifests](https://docs.expo.dev/guides/apple-privacy/)

## Етап 2. Підготовка Dev і TestFlight

### 1. Apple Developer і App Store Connect у браузері

1. У **Certificates, Identifiers & Profiles → Identifiers** зареєструйте явний App ID `com.artomk.planit` або відкрийте вже наявний. Увімкніть **Sign in with Apple** як primary App ID, **Associated Domains** і **Push Notifications**. Збережіть Team ID та App Identifier Prefix із запису.
2. У **Keys** створіть ключ Sign in with Apple для цього primary App ID. Збережіть Key ID і скачайте `.p8` у захищену папку поза репозиторієм.
3. Для Web створіть Services ID, наприклад `com.artomk.planit.web.dev`, та прив’яжіть його до primary App ID. Домен — `planitflow-dev.firebaseapp.com`. Return URL — `https://planitflow-dev.firebaseapp.com/__/auth/handler`. Нативний код має audience `com.artomk.planit`, а браузерний OAuth — Services ID.
4. У **Services → Sign in with Apple for Email Communication** зареєструйте фактичних відправників, з яких треба писати на `@privaterelay.appleid.com`. Для стандартних Firebase-шаблонів це `noreply@planitflow-dev.firebaseapp.com`. Брендовані листи PlanIt використовують окремий `DEV_SMTP_USER`. Перевірте його фактичний envelope sender, SPF/DKIM і доставлення на relay. Для першого входу через Apple користувач не має вручну підтверджувати вже верифіковану Apple адресу.
5. У App Store Connect уже створено запис **PlanIt: Timetable & Planner** для iOS з bundle ID `com.artomk.planit`, SKU `planit-ios` і основною мовою English (U.S.). Версія чернетки має збігатися з `package.json`. У **TestFlight → Internal Testing** створіть групу й додайте тестувальників з App Store Connect. [Запис PlanIt в App Store Connect](https://appstoreconnect.apple.com/apps/6844766017/distribution) · [Версія застосунку в App Store Connect](https://developer.apple.com/help/glossary/version-number/)
6. Для віддалених сповіщень у терміналі запустіть `npx.cmd --yes eas-cli@latest credentials --platform ios`, виберіть `testflight` → **Push Notifications**. Дайте EAS створити ключ або використайте вже дозволений APNs-ключ для цього застосунку. Ключ Sign in with Apple і APNs-ключ мають різне призначення. [Web OAuth](https://developer.apple.com/help/account/capabilities/configure-sign-in-with-apple-for-the-web) · [Private Email Relay](https://developer.apple.com/help/account/capabilities/configure-private-email-relay-service) · [EAS credentials](https://docs.expo.dev/app-signing/app-credentials/)

### 2. Firebase Console і термінал Windows

У **planitflow-dev → Project Settings** перевірте iOS app `com.artomk.planit`. У **Authentication → Sign-in method** увімкніть Apple і введіть Services ID, Team ID, Key ID і повний приватний ключ. Перевірте Google та Email/Password, Authorized domains і свіжий `GoogleService-Info.dev.plist` після увімкнення Google. Створіть/перевірте default Firestore і Storage bucket цього проєкту. Для Functions, Secret Manager і Storage потрібні білінг проєкту та доступ до відповідних API. [Firebase Apple Auth](https://firebase.google.com/docs/auth/ios/apple) · [Google для Expo](https://docs.expo.dev/guides/google-authentication/)

Виконайте з кореня PlanIt. Перші три запити очікують відповідно bundle ID, Apple Key ID і Team ID. Четверта команда читає `.p8` із файлу.

```powershell
$appleSignInKey = 'C:\path\outside\the\repository\AuthKey_KEYID.p8'
npm.cmd --prefix functions ci
npx.cmd --yes firebase-tools@15.34.1 functions:secrets:set APPLE_CLIENT_ID --project planitflow-dev
npx.cmd --yes firebase-tools@15.34.1 functions:secrets:set APPLE_KEY_ID --project planitflow-dev
npx.cmd --yes firebase-tools@15.34.1 functions:secrets:set APPLE_TEAM_ID --project planitflow-dev
npx.cmd --yes firebase-tools@15.34.1 functions:secrets:set APPLE_PRIVATE_KEY --data-file "$appleSignInKey" --project planitflow-dev
npx.cmd --yes firebase-tools@15.34.1 deploy --project planitflow-dev --only 'functions:revokeAppleAuthorization,functions:completeAccountDeletion'
npx.cmd --yes firebase-tools@15.34.1 deploy --project planitflow-dev --only 'firestore:rules,firestore:indexes,storage'
```

Прийміть запит про зв’язок IAM між Storage Rules і Firestore, якщо CLI його покаже. Підтвердьте на синтетичному акаунті, що worker може видаляти документи, вкладення й Auth user та записати `completedAt`. Для тесту листів окремо перевірте dev SMTP і розгорнуті account-email Functions. [Докладніше про видалення](account-deletion.md)

Для Web QA використовуйте `https://planitflow-dev.firebaseapp.com` як хост клієнта і Firebase `authDomain`. Поточний Hosting target `app` прив’язано до production. Запустіть команди з нового PowerShell без успадкованих Firebase override. Для dev скористайтеся окремою тимчасовою конфігурацією, якщо на dev Hosting ще немає клієнта. Вона копіює наявні rewrite для маршруту Settings.

```powershell
$planItDevWeb = Join-Path ([IO.Path]::GetTempPath()) ('planit-dev-web-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $planItDevWeb | Out-Null
$env:EXPO_NO_DOTENV = '1'
node --env-file=.env.development .\node_modules\expo\bin\cli export --platform web --output-dir "$planItDevWeb\dist"
if ($LASTEXITCODE -ne 0) { throw 'PlanIt dev web export failed' }
$planItHosting = (Get-Content -Raw firebase.json | ConvertFrom-Json).hosting
$planItHosting.PSObject.Properties.Remove('target')
$planItHosting | Add-Member -NotePropertyName site -NotePropertyValue 'planitflow-dev'
@{ hosting = $planItHosting } | ConvertTo-Json -Depth 15 | Set-Content -Encoding utf8 "$planItDevWeb\firebase.json"
npx.cmd --yes firebase-tools@15.34.1 deploy --project planitflow-dev --config "$planItDevWeb\firebase.json" --only hosting
Remove-Item Env:EXPO_NO_DOTENV
```

Для Safari перевірте і popup, і redirect. Розміщення клієнта на тому самому хості, що й Firebase auth helper, дає redirect доступ до першостороннього сховища. [Firebase redirect best practices](https://firebase.google.com/docs/auth/web/redirect-best-practices)

### 3. Збірка і завантаження в TestFlight

Для тестування на iPhone через Codemagic скористайтеся [інструкцією для iOS Dev Client](IOS_DEV_CODEMAGIC.md).

У середовищі EAS `production` мають бути публічні Firebase/Google змінні `planit-hub` і файловий секрет `GOOGLE_SERVICE_INFO_PLIST` з production plist. Локальний `GoogleService-Info.plist` теж має належати `planit-hub`: `app.config.js` звіряє його з EAS.

**Один білд для TestFlight і App Store**

1. Виберіть у `npm.cmd run build` пункт **iOS для TestFlight і App Store · без автоподання** або виконайте `npm.cmd run build:ios-store` для поточної версії. Профіль `production` використовує `planit-hub`, робочі ID AdMob і нативний модуль покупок. Ключ iOS RevenueCat можна вказати в Functions після завантаження білда. Для Expo з CocoaPods залишайте [RevenueCat 11](https://www.revenuecat.com/docs/sdk-guides/react-native-cocoapods-to-spm-migration#expo-apps).
2. Перевірте в журналі EAS встановлення `RNPurchases`, `PurchasesHybridCommon` і `RevenueCat`. Завантажте саме цей артефакт командою `npx.cmd --yes eas-cli@latest submit --platform ios --profile production --id <EAS_BUILD_ID>`. Дочекайтеся обробки та додайте білд до внутрішньої групи TestFlight. Зареєструйте тестовий пристрій в AdMob до перевірки реклами.
3. Завершіть налаштування App Store Connect і RevenueCat та виконайте [перевірку підписки](PREMIUM_QA.md#тестова-підписка-на-iphone). Перевірте ціну, покупку й відновлення саме в завантаженому білді.
4. В App Store Connect [виберіть цей білд](https://developer.apple.com/help/app-store-connect/manage-builds/choose-a-build-to-submit) для відповідної нової версії. Додайте версію, групу PlanIt Orbit і першу підписку до [одного подання на перевірку](https://developer.apple.com/help/app-store-connect/manage-submissions-to-app-review/submit-an-in-app-purchase). Вкажіть дані окремого акаунта для перевірки та залиште покупки доступними до завершення App Review.

**Окрема тестова збірка.** Пункт **iOS лише для TestFlight · тестова реклама й автоподання** запускає профіль `testflight` з `--auto-submit`. Він призначений для перевірок із демонстраційною рекламою й окремим тестом StoreKit. Для публікації використовуйте профіль `production` вище.

Для розробки на iPhone виберіть у тому самому меню **Зібрати iOS Dev Client · дев база**: профіль `ios-development`, Firebase `planitflow-dev`, установлення за посиланням EAS на зареєстрований iPhone. Перебудова потрібна лише після змін нативних залежностей, плагінів або `app.config.js`. Код JavaScript застосунок бере з Metro: **Запустити Metro для Dev Client**, iPhone і комп’ютер в одній мережі.

- У квитку EAS перевірте macOS/Xcode та SDK, `pod install`, наявність GoogleSignIn, RNFBAnalytics і RNFBCrashlytics, RNGoogleMobileAds, Google-Mobile-Ads-SDK та GoogleUserMessagingPlatform і відсутність FirebaseAnalytics IdentitySupport. У збірці має бути `GoogleService-Info.plist` із `PROJECT_ID=planit-hub`.
- Якщо є доступ до IPA, перевірте `PrivacyInfo.xcprivacy` у app bundle і ресурси сторонніх SDK, включно зі статично лінкованими SDK. Перевірте `CFBundleShortVersionString`, номер збірки, Google URL scheme, Apple і Associated Domains entitlements. Результат обробки App Store Connect підтвердить статус `ITMS-91053` / `ITMS-91061`.
- Після обробки в App Store Connect додайте збірку до внутрішньої групи, заповніть What to Test і встановіть її через TestFlight.

[Файлові змінні EAS](https://docs.expo.dev/eas/environment-variables/usage/) · [TestFlight через EAS](https://docs.expo.dev/submit/testflight/) · [Вимоги Apple до сторонніх SDK](https://developer.apple.com/support/third-party-SDK-requirements/)

### 4. QA на реальному iPhone

- Чиста інсталяція, Guest Mode, створення й редагування заняття/завдання, перезапуск офлайн і повторне відкриття після відновлення мережі. Перевірте EN/UK, світлу й темну теми, кнопку Apple на 375–393 pt, великий текст та Reduce Motion. У VoiceOver перевірте повідомлення про пропущену згоду й окремий фокус для редагування завдання, позначки виконання, заняття та вкладень.
- Локальне нагадування про заняття і щоденне зведення після надання та відмови в дозволі, під блокуванням і після перемикання активного розкладу. Окремо підтвердьте push про вхід на інший пристрій через APNs.
- Google — вхід, скасування, вихід, повторний вхід, прив’язка/відв’язка. Подивіться, чи успішно відкривається розклад після повернення Google OAuth.
- Apple — окремі тестові Apple Accounts для Share My Email та Hide My Email. Перевірте в Firebase `emailVerified=true`, у Hide My Email домен `privaterelay.appleid.com`, успішні читання й записи Firestore та збереження Firebase UID й імені після повторного входу. Перевірте згоду під час прив’язки, відв’язку за наявності іншого способу, скасування і помилку іншого акаунта.
- Видаліть синтетичні акаунти на iOS і Web. На iOS знайдіть HTTP 204 від `revokeAppleAuthorization`, перевірте зникнення дозволу в Apple Account і `completedAt` від `completeAccountDeletion`. На Web перевірте popup і redirect з реавтентифікацією. На Android перевірте прив’язаний Google або пароль і текст ручного відкликання. Перевірте видалення Firebase Auth user, вкладення, власного share і блокування записів зі старого сеансу.
- У тестових наборах використовуйте окремі Apple Accounts. TestFlight і App Store використовують той самий Apple App ID. Дозвіл Apple може бути спільним для нативного й браузерного входу в межах однієї групи, хоча Firebase-проєкти окремі.
- Для поширеного розкладу перевірте перегляд і збереження копії з dev-кодом у dev-клієнті. Після AASA повторіть із HTTPS-посиланням у Notes або Messages, коли застосунок закритий і коли вже відкритий.

## Етап 3. Пакет до App Review після погодження

### Безпечний перехід до planit-hub

1. Зафіксуйте схвалений TestFlight build ID і commit, поточні версії Functions/rules та конфіг Android/Web. Підготуйте зіставлення правил із поточним бекендом, тести чинного Android/Web видалення й відновлення сесій та план відкату до зафіксованих версій. Спочатку потрібні Functions, потім правила й клієнт.
2. Для Web Apple додайте production Services ID до тієї самої Apple-групи. Перевірте фактичний `authDomain` кожного Web-клієнта. Поточний PlanIt Web використовує `app.planitflow.com`, тому його callback — `https://app.planitflow.com/__/auth/handler`. Реєструйте інші return URLs, наприклад Firebase default domain чи сайт видалення, лише якщо вони реально використовуються як authDomain. Збережіть діючі Google і Email/Password налаштування.
3. Зареєструйте Apple provider у `planit-hub` та перевірте production iOS registration і plist. Повторіть чотири команди секретів із `--project planit-hub`, використовуючи затверджені production credentials. Розгорніть дві названі Functions і тільки після перевірки сумісності — правила та потрібні індекси. Перевірте production Firebase на iOS і поточних Android та Web на тестових акаунтах, включно з видаленням старим клієнтом.
4. Підтвердьте в EAS `production` проєкт Firebase `planit-hub` і порівняйте Android EAS-змінні, файли сервісів та ключі зі збереженим конфігом. За потреби додайте `GOOGLE_SERVICE_INFO_PLIST` як **File / Secret / production**. Для App Review використайте перевірений білд профілю `production` із розділу про TestFlight. Якщо раніше перевіряли тільки профіль `testflight`, спочатку створіть релізну збірку.
5. Опублікуйте оновлені EN/UK юридичні сторінки через `npm.cmd run legal:publish` після погодження. Перевірте публічні URL політики, підтримки й видалення.

Перед оновленням Universal Links звірте AASA на домені й у CDN Apple з префіксом підписаного App ID. У відповіді мають бути `application/json`, запис для PlanIt і маршрут поширення. Окремо перевірте Firebase Auth links для `/__/auth/links` на їхньому Firebase-хості. [AASA на домені](https://app.planitflow.com/.well-known/apple-app-site-association) · [AASA у CDN Apple](https://app-site-association.cdn-apple.com/a/v1/app.planitflow.com) · [Діагностика Universal Links](https://developer.apple.com/documentation/technotes/tn3155-debugging-universal-links)

### Банер AdMob для iPhone

1. В AdMob відкрийте наявний iOS-застосунок [PlanIt](https://apps.apple.com/app/id6844766017) (`com.artomk.planit`). Звірте ID видавця у [файлі app-ads.txt](https://planitflow.com/app-ads.txt). В App Store Connect вкажіть `https://planitflow.com` у **Marketing URL**, перевірте в AdMob підтвердження застосунку і статус перевірки. [Пояснення Google](https://support.google.com/admob/answer/9675354)
2. Використовуйте наявний блок `planit-ios-top-banner` з автоматичним оновленням Google. Перевірте обмеження категорій, рейтинг G та відповідність аудиторії. Не вмикайте персоналізацію чи збір даних для відстеження. У **Privacy & messaging** для iOS опубліковано форму `planit-ios-eu` для ЄЕЗ, Великої Британії та Швейцарії. Для всіх запитів iOS застосунок вмикає [обмежену обробку даних Google](https://developers.google.com/admob/ios/privacy/us-states) через `gad_rdp=true`. Перевірте сигнал `rdp` у тестовому запиті та окремо оцініть вимоги штатів США щодо повідомлень. Перевірте мови, посилання на політику, відмову й повторне відкриття форми. Не додавайте повідомлення IDFA. Звірте правила для неповнолітніх у регіонах розповсюдження. Рейтинг G обмежує зміст реклами, UMP не визначає вік. [UMP](https://developers.google.com/admob/ios/privacy) · [Вікові обмеження](https://developers.google.com/admob/ios/targeting)
3. Dev, симулятор, Preview та профіль `testflight` використовують демонстраційні ID Google. Не випускайте тестову збірку в App Store. Для магазину звірте в `eas.json` → `build.production.ios.env` обидва публічні значення `EXPO_PUBLIC_ADMOB_IOS_APP_ID` (із `~`) і `EXPO_PUBLIC_ADMOB_IOS_BANNER_ID` (із `/`). Білд профілю `production` використовує робочі ID також у TestFlight. Звірте `EXPO_PUBLIC_FORCE_TEST_ADS=false`. Не надсилайте ці зміни через OTA на версію без SDK. У фінальному Info.plist перевірте `GADApplicationIdentifier`, `GADDelayAppMeasurementInit=true`, `SKAdNetworkItems` та відсутність `NSUserTrackingUsageDescription`. Перед перевіркою робочої конфігурації зареєструйте тестовий пристрій в AdMob і переконайтеся, що оголошення тестове. Не натискайте робочу рекламу. [Тестові оголошення](https://developers.google.com/admob/ios/test-ads)
4. На iPhone перевірте перший запуск, відмову, зміну вибору в налаштуваннях, повернення з фону, відсутність мережі, клавіатуру, модальні вікна та Orbit. На екранах розкладу, завдань і ШІ-помічника має бути не більше одного банера поза зоною камери та кнопок. У налаштуваннях перевірте скаргу на рекламу з поштовим застосунком і без нього. Віджети й сповіщення не містять реклами. [Apple §2.5.18](https://developer.apple.com/app-store/review/guidelines/) · [Розміщення банера](https://support.google.com/admob/answer/6275345)

### App Privacy

Виберіть **Yes, we collect data**. Відповідь **No tracking** підтвердьте за фактичним використанням даних усіма SDK та рекламними партнерами. Нижче матриця на основі коду та SDK. Перед публікацією звірте її зі звітом Xcode Privacy Report з фінального архіву та перевірте для iOS-потоку GA4 зв’язки з рекламними продуктами. Перевірте цілі й зв’язок даних із користувачем для [Google Mobile Ads](https://developers.google.com/admob/ios/privacy/data-disclosure). [Apple App Privacy](https://developer.apple.com/app-store/app-privacy-details/) · [Розкриття Firebase для iOS](https://firebase.google.com/docs/ios/app-store-data-collection)

| Тип в App Store Connect | Linked to user | Purpose | Джерело |
| --- | --- | --- | --- |
| Name | Yes | App Functionality | Ім’я профілю, імена викладачів у хмарному розкладі |
| Email Address | Yes | App Functionality | Firebase Auth, Apple relay, введені контактні дані |
| Phone Number | Yes | App Functionality | Номери, які користувач може додати до контактів викладача |
| Other User Content | Yes | App Functionality | Розклади, завдання, плани, інтервали фокусування, текст запитів ШІ, нотатки, посилання, документи й записи поширення |
| Purchase History | Yes | App Functionality | Для збірок із покупками через RevenueCat, зокрема підтвердження, поновлення, повернення коштів та пільговий період |
| Photos or Videos | Yes | App Functionality | Хмарні вкладення, зокрема фотографії |
| Customer Support | Yes | App Functionality | Листи до підтримки |
| User ID | Yes | App Functionality | Firebase UID, керування акаунтом і сеансами, ID у Crashlytics |
| Device ID | Yes | App Functionality, Analytics, Third-Party Advertising | AdMob і записи пристроїв, push, Firebase installation/app-instance IDs, діагностика |
| Coarse Location | Yes | Analytics, Third-Party Advertising | Регіон за IP у Google Analytics та AdMob |
| Advertising Data | Перевірити | Third-Party Advertising, Analytics | Покази й взаємодії з банером AdMob |
| Product Interaction | Yes | Analytics, App Functionality, Third-Party Advertising | Події AdMob, перегляди екранів, події використання, breadcrumbs для Crashlytics |
| Other Usage Data | Yes | Analytics | Сеанси, тривалість використання й автоматичні події Firebase Analytics |
| Crash Data | Yes | App Functionality | Збої AdMob і Firebase Crashlytics, пов’язаний із Firebase UID після входу |
| Performance Data | Yes | App Functionality, Analytics | Діагностичні метрики Crashlytics і події SDK AdMob |
| Other Diagnostic Data | Yes | App Functionality | Тип пристрою/ОС, стан застосунку і технічні помилки |
| Other Data Types | Yes | App Functionality | IP-адреса й історія входів для безпеки акаунта |

Для Device ID та Usage Data вказано **Yes** з урахуванням зв’язку з ідентифікатором інсталяції та використання breadcrumbs у звітах із Firebase UID. Не обирайте Precise Location, Advertising Data, Third-Party Advertising. Для збірки з Premium перевірте також випадковий ID RevenueCat в User ID та історію покупок у Purchases. Окремо перевірте SDK і фінальну конфігурацію за [App Privacy Details](https://developer.apple.com/app-store/app-privacy-details/). Контакти викладачів вводять у розкладі. Доступ до системної адресної книги відсутній.

### Звірка Premium з Google Play

Для [Data safety](https://support.google.com/googleplay/android-developer/answer/10787469) звірте ідентифікатори акаунта й пристрою, історію покупок, файли, фото, події календаря, вміст користувача, взаємодії із застосунком, діагностику та дані рекламних SDK із фактичною Android-збіркою. Перевірте цілі, зв’язок з акаунтом, обов’язковість, передавання третім сторонам та видалення. Окремо перевірте Google Play Billing, RevenueCat, Firebase, AdMob і OpenAI. Врахуйте право користувача відмовитися від запиту ШІ.

Фотографія фону, чернетки, історія запитів та скорочення зберігаються на пристрої. Помічник читає фото й документи локально й передає на перевірку та обробку погоджений текст і дату. Це окремий сценарій від розпізнавання розкладу. Системне диктування може звертатися до зовнішньої служби. Звірте поведінку на фізичному пристрої. Експорт плану ініціює користувач. PlanIt не читає календар пристрою. Перевірте показ завдань і таймерів на заблокованому екрані.

### Метадані App Store Connect

- **Age Rating.** Укажіть **Advertising: Yes** і звірте решту відповідей з функціями фінальної збірки. **User-Generated Content: Yes**, оскільки розклад, створений користувачем, може відкрити будь-хто з посиланням. Для App Review опишіть поширення без каталогу, строк дії та можливість автора вимкнути посилання. До подання звірте доступні механізми повідомлення про вміст із §1.2. Умови дозволяють створення акаунта з 13 років. Використайте **Override to Higher Age Rating** для 13+, якщо система видає нижчий рейтинг. **Made for Kids: No**. [Анкета рейтингу](https://developer.apple.com/help/app-store-connect/reference/app-information/age-ratings-values-and-definitions) · [Guideline 1.2](https://developer.apple.com/app-store/review/guidelines/#user-generated-content)
- **Privacy Policy URL.** EN `https://planitflow.com/en/wiki/privacy`, UK `https://planitflow.com/uk/wiki/privacy`. **Support URL.** `https://planitflow.com`. **Privacy Choices URL.** `https://planitflow.com/delete`. Перевірте контакти підтримки та опубліковані редакції перед поданням.
- **Screenshots.** 1–10 реальних знімків роботи на iPhone, PNG або JPEG без альфа-каналу. Для основного набору підійде **iPhone with Dynamic Island (large display)**, наприклад `1320 × 2868`. Якщо цього набору немає, Apple вимагає **iPhone with Face ID (large display)**, наприклад `1284 × 2778`. За потреби додайте середній Dynamic Island `1206 × 2622` або `1179 × 2556`. Вимога щодо знімків iPhone Duo діятиме з квітня 2027 для застосунків на iOS 27.1 SDK або новішому. [Таблиця розмірів Apple](https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications/)
- **Export Compliance.** Білд уже оголошує `ITSAppUsesNonExemptEncryption=false`. Якщо App Store Connect все одно запитує декларацію, звірте відповідь з фактичними SDK фінального архіву і країнами розповсюдження. [Apple Export Compliance](https://developer.apple.com/help/app-store-connect/manage-app-information/overview-of-export-compliance/)

### Локалізація наступної версії

| Поле | Українська | English (U.S.) |
| --- | --- | --- |
| Назва | PlanIt: Розклад занять | PlanIt: Timetable & Planner |
| Підзаголовок | Завдання й нагадування | Class schedule and tasks |
| Ключові слова | `студент,пари,навчання,університет,домашні,дедлайн` | `student,homework,college,school,syllabus,deadline,reminder,course,study,share` |
| Політика конфіденційності | `https://planitflow.com/uk/wiki/privacy` | `https://planitflow.com/en/wiki/privacy` |

**Опис UK**

> Складіть розклад занять, стежте за дедлайнами й діліться розкладом із групою.
>
> - Записуйте аудиторії, викладачів і нотатки. Налаштовуйте заняття щотижня або у вибрані тижні циклу.
> - Гортайте дні, додавайте завдання до занять і зберігайте фото разом із матеріалами.
> - Увімкніть нагадування про заняття та щоденне зведення.
> - Надсилайте групі посилання або код розкладу й вимикайте доступ у будь-який момент.
> - Почніть без акаунта або увійдіть через Apple, Google чи електронну пошту для синхронізації між iPhone, Android і вебверсією.

**Description EN**

> Build your class schedule, keep track of deadlines, and share your timetable with your group.
>
> - Add rooms, teachers, and notes. Repeat classes every week or in selected weeks.
> - Swipe through the days to see upcoming classes, add tasks, and attach photos to class materials.
> - Turn on class reminders and a daily summary.
> - Share a schedule by link or code and turn off access at any time.
> - Start as a guest or sign in with Apple, Google, or email to sync across iPhone, Android, and the web.

| Кадр | Українська | English (U.S.) | Екран iPhone |
| --- | --- | --- | --- |
| 1 | Розклад занять на сьогодні | See your next class | Денний розклад зі смугою дат, найближчим заняттям і аудиторією. |
| 2 | Завдання з дедлайнами | See what’s due | Список із кількома термінами та пов’язаними заняттями. |
| 3 | Поділіться розкладом із групою | Share a class schedule | Поширення кодом або посиланням і результат для одержувача. |
| 4 | Заняття у вибрані тижні | Repeat on selected weeks | Редактор повторення заняття в циклі. |
| 5 | Нагадування перед заняттям | Get reminded before class | Сповіщення на екрані блокування з навчальним прикладом. |

Зніміть обидва набори з релізного iPhone-білду із синтетичними даними. Перед збереженням перевірте відображення метаданих українською, доступність у запланованих країнах та заяви про доступність за результатами перевірки на iPhone. [Вимоги до картки](https://developer.apple.com/app-store/product-page/) · [Локалізація](https://developer.apple.com/help/app-store-connect/manage-app-information/localize-app-information/) · [Доступність за країнами](https://developer.apple.com/help/app-store-connect/manage-your-apps-availability/manage-availability-for-your-app-on-the-app-store/) · [Мітки доступності](https://developer.apple.com/help/app-store-connect/manage-app-accessibility/manage-accessibility-nutrition-labels/)

### App Review Notes · English

Заповніть поля App Review Information тестовим Email/Password акаунтом із підтвердженою поштою і без MFA та окремим акаунтом, який дозволено видалити. Код розкладу має відкриватися до завершення рев’ю. [App Review information](https://developer.apple.com/help/app-store-connect/reference/app-information/platform-version-information)

```text
PlanIt helps students organize their class schedules, tasks, and materials.

Guest Mode: On the welcome screen, tap Continue as guest. You can create and edit a schedule and tasks without an account. A signed-in account enables cloud sync, cloud attachments, and schedule sharing.

Sign in with Apple and Google are available on the sign-in screen. Reviewers can use their own Apple Account to try Share My Email or Hide My Email. The email demo account below gives access to the signed-in features.

To test the monthly PlanIt Orbit subscription, sign in with the demo account below and open Settings → PlanIt Orbit. The screen shows the App Store price, renewal terms and Restore purchases. After subscribing, reopen the same screen to check access and manage the subscription.

To delete an account, open Settings → Account Settings → Delete Account. Verify with the linked sign-in method and confirm permanent deletion. If Apple is linked, the iOS app asks for Apple verification and revokes the Sign in with Apple authorization before cloud deletion starts. Please use the separate disposable account below for deletion testing.

The free iPhone app requests one non-personalized AdMob banner on Schedule, Tasks and the AI assistant after Google UMP permits requests. Orbit removes the banner. Settings → Report an inappropriate ad explains ad selection and opens an email draft. Settings → Advertising privacy reopens the Google form where required. The app does not request IDFA. Firebase Analytics measures usage, and Crashlytics reports errors and crashes.

Demo account: [VERIFIED_TEST_EMAIL] / [DEMO_PASSWORD]
Disposable deletion account: [VERIFIED_DELETION_EMAIL] / [DELETION_PASSWORD]
Shared schedule: [SHARE_CODE] or https://app.planitflow.com/share/[SHARE_CODE]
Review contact: [NAME], [EMAIL], [PHONE_WITH_COUNTRY_CODE]
```

## Підтримка поширених розкладів

- «Поскаржитися на розклад» доступно всім, хто відкрив поширений розклад. Поштова програма відкриває чернетку для служби підтримки з посиланням на розклад. Користувач додає опис і сам надсилає лист. Якщо пошта на пристрої не налаштована, адресу й посилання можна скопіювати з екрана.
- Перевіряйте вхідні листи з темою `PlanIt · Shared schedule report` або `PlanIt · Скарга на поширений розклад`. Звіряйте код із посиланням на `app.planitflow.com/share/`, перевіряйте зміст скарги й відповідайте від імені підтримки.
- Автор може вилучити власне посилання в налаштуваннях поширення. Для підтвердженої скарги оператор із доступом до Firestore встановлює `isActive: false` у `shared_schedules/{code}`. Якщо є публічна проєкція, встановіть те саме в `public_shared_schedules/{code}`. Перевірте, що посилання більше не відкривається в новому вікні без входу. Копії, які одержувачі вже зберегли, залишаються в їхніх розкладах.
- Якщо власник систематично зловживає поширенням, перевірте його активні посилання за `ownerId` і передайте рішення про обмеження акаунта оператору Firebase Authentication. Призупинення акаунта саме по собі не відкликає вже опубліковані посилання.
