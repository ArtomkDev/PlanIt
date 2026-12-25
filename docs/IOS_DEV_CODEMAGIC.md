# PlanIt iOS Dev Client у Codemagic

Коли користувач просить «Запусти iOS Dev у Codemagic», збери **PlanIt iOS Dev Client** для `planitflow-dev`. Використовуй workflow `planit-ios-dev`, підпис ad hoc і конфігурацію Debug. Залиш TestFlight, App Store, продакшн і `main` без змін. Команда `npm run build:ios-dev` запускає EAS.

## Внутрішній номер PlanIt

Команда `start` передає [новий номер збірки](BUILD_NUMBERS.md) через змінну `PLANIT_BUILD_NUMBER`. Перед запуском перевір, що гілка містить актуальні `codemagic.yaml`, `app.config.js` і `scripts/build-info.cjs`. Для ручного запуску в браузері, зокрема для TestFlight, після перевірки гілки виконай `npm run --silent build:reserve -- ios <версія-з-гілки>` і передай значення `number` у `PLANIT_BUILD_NUMBER` лише для цього запуску. Номер App Store Connect залишається окремим.

## Швидкий запуск із готової гілки

Виконуй команди з основної папки PlanIt. Потрібні Git, Node.js 22 і залежності проєкту. У PowerShell можна викликати `npm.cmd`. У кутових дужках вказані значення для підстановки.

1. Перевір `git status --short`. Запусти `npm run ios:dev` або вибери **iOS Dev Client · гілки Codemagic** у меню `npm run build`. Це лише список віддалених гілок і SHA. Вибери гілку останньої придатної Dev-збірки за історією [PlanIt у Codemagic](https://codemagic.io/app/6b21359760c98ebb5ef3bf15). Порядок списку не визначає свіжість.
2. Переглянь коміт і потрібні нативні зміни. Якщо вони ще локальні або є сумніви, виконай підготовку нижче. Після змін тільки у JavaScript зазвичай достатньо Metro. Якщо користувач прямо просить нову збірку, виконай запит.
3. Запусти `npm run ios:dev -- check <гілка>`. Скрипт перевірить віддалений YAML, підпис, Firebase, Expo Dev Client і підключення App Check. Звір посилання на коміт. Перевірка конфігурації не замінює перегляду коду та компіляції.
4. Виконай надруковану команду `npm run ios:dev -- start <гілка> <повний SHA>` один раз. Лише `start` замовляє збірку й може витрачати хвилини Codemagic. За наявності активної збірки цієї гілки команда покаже її посилання. Звір її SHA, адже гілку могли оновити.
5. Збережи ID й посилання. Виконай `npm run ios:dev -- status <ID> <повний SHA>`. Codemagic приймає назву гілки, тому звір фактичний SHA після отримання коду. Після тайм-ауту або втрати відповіді спершу перевір `npm run ios:dev -- recent` і сторінку Builds. Не запускай паралельні копії команди.

## Якщо потрібні локальні зміни

1. Запусти `npm run ios:dev -- prepare <базова-гілка>`. Команда створить окрему тимчасову копію GitHub і покаже відмінності в основних нативних шляхах. Вона не переносить файлів із робочої папки. Перевір також залежності плагінів, нові ресурси й скрипти, які використовує збірка.
2. У виведеній папці створи нову гілку командою `git switch -c codemagic/ios-dev-<зміна>-<дата>`. Перенеси тільки перевірені зміни. Узгодь `package.json` з `package-lock.json`. Якщо переносиш `postinstall`, перевір наявність скрипта і всіх його імпортів у гілці. Для локального Metro залишай код розпізнавання на комп’ютері, якщо він не потрібен для нативної збірки.
3. Переглянь скрипти перед виконанням. Перевір чисте встановлення через `npm ci --include=dev --legacy-peer-deps`, потім `npm run legal:sync` і `node --test tests/iosAppStoreCompliance.test.cjs`. Для перевірки Expo prebuild у цій копії задай тестові змінні з `codemagic.yaml`, локальний шлях до dev plist і `APPLE_TEAM_ID`. Виконай `npx --no-install expo prebuild --platform ios --no-install`. У `AppDelegate.swift` має бути один виклик `FirebaseApp.configure()` після `RNFBAppCheckModule.sharedInstance()`. Перевір імпорт `RNFBAppCheckModule.h` у bridging header. Не передавай токен Codemagic скриптам збірки.
4. Репозиторій **публічний**. Виконай `git add -- <переглянуті шляхи>`, `git diff --cached --check`, `git diff --cached` і `git status --short`. Виключи ключі, plist Firebase, профілі, .env, персональні файли, граф і згенеровані каталоги. Зроби окремий коміт і `git push -u origin HEAD` лише для нової Dev-гілки в межах дозволеного завдання. Не використовуй примусовий push.
5. Якщо Git не має доступу для запису, а GitHub відкрито в Chrome, створи там нову гілку від тієї самої бази. Для змін без вилучень та перейменувань експортуй **тільки переглянуті файли** з коміту в порожню тимчасову папку через `git archive --format=zip --output=<архів> HEAD -- <переглянуті шляхи>`. Розпакуй і перенеси вміст через **Add file → Upload files** зі збереженням шляхів. Перевір гілку й список файлів перед комітом. Завантаження файлів не видалить старих шляхів.
6. У тимчасовій копії виконай `git fetch origin <нова-гілка>` і `git diff --exit-code HEAD FETCH_HEAD`. Повернися в основну папку, виконай `check` для нової гілки і використовуй SHA з GitHub. Прибери лише створені для цього запуску тимчасові копії після перевірки, що потрібні зміни збережені.

## Доступ до Codemagic

До запуску перевір, що профіль ad hoc для `com.artomk.planit` дозволяє App Attest і Associated Domains. Профіль віджета окремий. Якщо є підписана попередня IPA, звір UUID її `Payload/PlanIt.app/embedded.mobileprovision` з профілем у журналі `xcode-project use-profiles`. Не публікуй профіль або список пристроїв.

У Firebase `planitflow-dev` звір `GOOGLE_APP_ID` із dev plist з ідентифікатором активного iOS-застосунку. Перевір окремо реєстрацію App Attest і [поле `teamId` у записі iOS-застосунку](https://firebase.google.com/docs/reference/firebase-management/rest/v1beta1/projects.iosApps/get). Воно має збігатися з `com.apple.developer.team-identifier` у підписі PlanIt. [Firebase використовує Team ID під час перевірки App Attest](https://firebase.google.com/docs/reference/appcheck/rest/v1/projects.apps.appAttestConfig).

Якщо в профілі бракує дозволу, перевір можливості App ID в Apple Developer. Після зміни можливостей [Apple вимагає оновити профілі цього App ID](https://developer.apple.com/help/account/identifiers/enable-app-capabilities/). Перевір новий профіль і відповідність сертифіката в [Codemagic](https://docs.codemagic.io/code-signing-yaml/signing-ios/) до наступного запуску.

Для `start`, `recent` і `status` через [API Codemagic](https://docs.codemagic.io/rest-api/builds/) потрібна приватна змінна середовища `CM_API_TOKEN`. Власник може передати її процесу з менеджера секретів за [інструкцією Codemagic](https://docs.codemagic.io/rest-api/codemagic-rest-api/). Не проси токен у чаті, не виводь його, не передавай аргументом і не зберігай у проєкті. Для підпису потрібні зареєстрований iPhone і профіль ad hoc. Група `planit_ios_dev` у Codemagic має містити `APPLE_TEAM_ID` та `PLANIT_DEV_GOOGLE_SERVICE_INFO_BASE64`.

**Без API-токена** виконай `check`, відкрий [Codemagic](https://codemagic.io/apps) у Chrome, перевір активні збірки PlanIt. У **Start new build** онови список гілок, вибери перевірену гілку й **PlanIt iOS Dev Client**. Залиш SSH/VNC та підвищений пріоритет вимкненими. Перевір вершину гілки ще раз, запусти один раз і звір SHA у **Build overview**.

## Що повідомити користувачеві

Дай посилання на сторінку збірки, номер, гілку, коміт і фактичний статус. Черга означає, що запит прийнято. Готовність підтверджують `finished`, правильний SHA і файл `.ipa` в Artifacts. У разі збою вкажи етап і причину без секретів. Не публікуй приватні URL завантаження.

Для перевірки на iPhone встанови підписану збірку з Artifacts, запусти `npm run dev-start` з основної папки і відкрий PlanIt через QR-код. Фізичний iPhone використовує [Apple App Attest](https://firebase.google.com/docs/app-check/ios/app-attest-provider) навіть у Debug. У підписаному застосунку перевір `com.apple.developer.devicecheck.appattest-environment=production` та `webcredentials:planitflow-dev.firebaseapp.com`. Значення `production` тут стосується сервісу Apple. Проєкт Firebase залишається `planitflow-dev`. [Debug-токен iOS](https://firebase.google.com/docs/app-check/ios/debug-provider) потрібен лише для симулятора. Не вимикай App Check і не надсилай фото для перевірки без окремого дозволу.

Якщо `GenerateAppAttestChallenge` повертає 200, а `ExchangeAppAttestAttestation` повертає 400 з `FAILED_PRECONDITION`, спершу звір реєстрацію та Team ID у Firebase. Після виправлення лише цих полів повтори перевірку на тому самому iPhone з наявною збіркою. Успішний обмін має передувати запиту ключа адміністратора.

Якщо App Check успішний, але iOS не підтверджує зв’язок із сайтом, порівняй `webcredentials.apps` на [Firebase Hosting Dev](https://planitflow-dev.firebaseapp.com/.well-known/apple-app-site-association) і [в кеші Apple](https://app-site-association.cdn-apple.com/a/v1/planitflow-dev.firebaseapp.com). Обидві відповіді мають містити `application-identifier` підписаного PlanIt. Різні вузли CDN можуть віддавати різні копії з кодом 200. Звір вміст і заголовки `Date`, `Age`, `Cache-Control`. Коли Apple вже віддає актуальний файл, [повторне встановлення тієї ж збірки оновлює прив’язку на пристрої](https://developer.apple.com/documentation/technotes/tn3155-debugging-universal-links). Попередньо перевір синхронізацію локальних даних. Заміна ключа адміністратора не оновлює кеш Apple.
