# Розшифрування звітів про помилки

У звіті Crashlytics рядки JavaScript вказують на місце у стисненому бандлі, наприклад `index.android.bundle:1:4708779`. Карта коду (source map) саме цієї збірки перетворює їх на файл і рядок.

## Де лежить карта

- **Android** (`build:aab`, `build:apk`): `builds/<збірка>/…-javascript.map`. Номер збірки записано поруч у `.release.json`.
- **iOS у Codemagic**: `main.jsbundle.map` серед артефактів `planit-ios-testflight`. Номер збірки є в журналі кроку «Generate and install iOS project».
- **iOS в EAS**: артефакти збірок `testflight` і `production`.

## Як розшифрувати

1. У звіті відкрийте **Keys** і знайдіть `build_number`. Він має збігатися з номером збірки, з якої взято карту.
2. Скопіюйте стек помилки в текстовий файл.
3. У Bash або cmd виконайте `npm run crash:decode -- <карта> < stack.txt`. PowerShell не підтримує `<`, тому там: `Get-Content stack.txt | npm.cmd run crash:decode -- <карта>`.

Для одного рядка достатньо `npm run crash:decode -- <карта> 1 4708779`.

Карта містить вихідний код. Не додавайте її в Git і не публікуйте.
