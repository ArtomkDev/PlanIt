param(
    [ValidateSet("aab", "apk", "all")]
    [string]$ArtifactType = "aab",
    [ValidateSet("production", "test")]
    [string]$AdsMode = "production"
)

$ErrorActionPreference = "Stop"

$artifactTypes = @($ArtifactType)
if ($ArtifactType -eq "all") { $artifactTypes = @("apk", "aab") }

$projectRoot = Split-Path -Parent $PSScriptRoot
$originalLocation = Get-Location

function Get-Sha256 {
    param([Parameter(Mandatory = $true)][string]$Path)

    $stream = [System.IO.File]::OpenRead($Path)
    $sha256 = [System.Security.Cryptography.SHA256]::Create()
    try {
        $hashBytes = $sha256.ComputeHash($stream)
        return ([System.BitConverter]::ToString($hashBytes)).Replace('-', '').ToLowerInvariant()
    } finally {
        $sha256.Dispose()
        $stream.Dispose()
    }
}

try {
    Set-Location $projectRoot

    if (Test-Path ".env") {
        Get-Content .env | ForEach-Object {
            $line = $_.Trim()
            if ($line -and !$line.StartsWith("#") -and $line.Contains("=")) {
                $name, $value = $line -split '=', 2
                Set-Content "env:$($name.Trim())" $value.Trim()
            }
        }
    }

    if ($artifactTypes -contains "aab" -and $AdsMode -ne "production") {
        throw "Play Store app bundles require production ads. Use the test APK command for test ads."
    }

    # Release artifacts must never inherit the local development test-ad switch.
    $env:EXPO_PUBLIC_FORCE_TEST_ADS = "false"
    if ($AdsMode -eq "test") { $env:EXPO_PUBLIC_FORCE_TEST_ADS = "true" }
    $env:PLANIT_BUILD_PLATFORM = "android"
    $androidEnv = (Get-Content -Raw eas.json | ConvertFrom-Json).build.production.android.env
    $env:EXPO_PUBLIC_SCHEDULE_RECOGNITION = $androidEnv.EXPO_PUBLIC_SCHEDULE_RECOGNITION
    $env:EXPO_PUBLIC_TASK_ASSISTANT = $androidEnv.EXPO_PUBLIC_TASK_ASSISTANT
    $env:CI = "1"
    $env:NODE_ENV = "production"

    $productionProjectId = & node -p "require('./src/config/firebaseProjects.cjs').FIREBASE_PRODUCTION_PROJECT_ID"
    if ($env:EXPO_PUBLIC_FIREBASE_PROJECT_ID -ne $productionProjectId) {
        throw "Release builds must use the production Firebase project '$productionProjectId'."
    }

    $packageJson = Get-Content -Raw -Path package.json | ConvertFrom-Json
    $version = $packageJson.version
    $date = Get-Date -Format "yyyy-MM-dd_HH-mm-ss"
    $buildsDir = Join-Path $projectRoot "builds"
    $sourceKey = Join-Path $projectRoot "credentials\my-release-key.keystore"
    if (!(Test-Path -LiteralPath $sourceKey)) {
        throw "Release signing keystore is missing."
    }
    foreach ($variableName in @("ANDROID_KEYSTORE_ALIAS", "ANDROID_KEYSTORE_PASSWORD", "ANDROID_KEY_PASSWORD")) {
        if ([string]::IsNullOrWhiteSpace([Environment]::GetEnvironmentVariable($variableName))) {
            throw "Release signing setting '$variableName' is missing."
        }
    }
    if (!$env:JAVA_HOME) { $env:JAVA_HOME = "D:\Android\Android Studio\jbr" }
    if (!(Test-Path -LiteralPath (Join-Path $env:JAVA_HOME "bin\java.exe"))) {
        throw "Set JAVA_HOME to an installed JDK before building."
    }

    $androidSdkPath = $env:ANDROID_HOME
    if (!$androidSdkPath) { $androidSdkPath = $env:ANDROID_SDK_ROOT }
    $localProperties = Join-Path $projectRoot "android\local.properties"
    if (!$androidSdkPath -and (Test-Path -LiteralPath $localProperties)) {
        $sdkProperty = Select-String -LiteralPath $localProperties -Pattern '^\s*sdk\.dir\s*=' | Select-Object -First 1
        if ($sdkProperty) {
            $androidSdkPath = ($sdkProperty.Line -split '=', 2)[1].Trim().Replace('\\', '\').Replace('\:', ':')
        }
    }
    if (!$androidSdkPath) {
        foreach ($candidate in @((Join-Path $env:LOCALAPPDATA "Android\Sdk"), "D:\Android\Sdk")) {
            if (Test-Path -LiteralPath $candidate -PathType Container) { $androidSdkPath = $candidate; break }
        }
    }
    if (!$androidSdkPath -or !(Test-Path -LiteralPath (Join-Path $androidSdkPath "platform-tools\adb.exe"))) {
        throw "Set ANDROID_HOME to an installed Android SDK before building."
    }
    # Prebuild --clean removes local.properties, so retain the SDK in the environment.
    $env:ANDROID_HOME = (Resolve-Path -LiteralPath $androidSdkPath).Path
    $env:ANDROID_SDK_ROOT = $env:ANDROID_HOME

    Write-Host "1. Running Expo Prebuild (Generating Native Code & Widgets)..." -ForegroundColor Yellow
    $reservation = & npm.cmd run --silent build:reserve -- android
    if ($LASTEXITCODE -ne 0) { throw "Unable to reserve a PlanIt build number." }
    $build = $reservation | ConvertFrom-Json
    $env:PLANIT_BUILD_NUMBER = $build.number
    $env:PLANIT_ANDROID_VERSION_CODE = $build.versionCode
    Write-Host "PlanIt $($build.version) #$($build.number) (Android $($build.versionCode))"
    & npx expo prebuild --platform android --clean
    if ($LASTEXITCODE -ne 0) {
        throw "Expo prebuild failed with exit code $LASTEXITCODE."
    }

    $sourceAdi = Join-Path $projectRoot "credentials\adi-registration.properties"
    $targetAssets = Join-Path $projectRoot "android\app\src\main\assets"
    if (!(Test-Path -Path $targetAssets)) {
        New-Item -ItemType Directory -Path $targetAssets | Out-Null
    }
    if (Test-Path -Path $sourceAdi) {
        Copy-Item -Path $sourceAdi -Destination $targetAssets -Force
    }

    $targetKeyDir = Join-Path $projectRoot "android\app"
    if (Test-Path -Path $sourceKey) {
        Copy-Item -Path $sourceKey -Destination $targetKeyDir -Force
    }

    # Expo config plugins own the generated Gradle properties. Copying the old
    # credentials/gradle.properties over this file silently disabled R8.
    $gradlePropertiesPath = Join-Path $projectRoot "android\gradle.properties"
    $gradleProperties = Get-Content -Raw -LiteralPath $gradlePropertiesPath
    $requiredR8Properties = @(
        "android.enableMinifyInReleaseBuilds",
        "android.enableShrinkResourcesInReleaseBuilds",
        "android.r8.optimizedResourceShrinking",
        "android.enableR8.fullMode"
    )
    foreach ($propertyName in $requiredR8Properties) {
        $propertyPattern = "(?m)^$([regex]::Escape($propertyName))\s*=\s*true\s*$"
        if ($gradleProperties -notmatch $propertyPattern) {
            throw "Release configuration error: '$propertyName=true' is missing after Expo prebuild."
        }
    }
    if ($gradleProperties -notmatch '(?m)^AsyncStorage_db_size_in_MB\s*=\s*64\s*$') {
        throw "Release configuration error: the local schedule journal requires a 64 MiB AsyncStorage database."
    }
    if ($gradleProperties -notmatch '(?m)^org\.gradle\.jvmargs=.*-Xmx4096m.*-XX:MaxMetaspaceSize=1024m.*$') {
        throw "Release configuration error: Gradle needs 4 GiB heap and 1 GiB metaspace for R8."
    }

    Write-Host "2. Starting Gradle $($artifactTypes -join ' + ') release build with R8..." -ForegroundColor Cyan
    $androidDir = Join-Path $projectRoot "android"
    $keystoreAbsPath = Join-Path $androidDir "app\my-release-key.keystore"

    Push-Location $androidDir
    try {
        $gradleArguments = @(
            $artifactTypes | ForEach-Object { if ($_ -eq "aab") { "bundleRelease" } else { "assembleRelease" } }
        ) + @(
            "-Pandroid.injected.signing.store.file=$keystoreAbsPath",
            "-Pandroid.injected.signing.store.password=$env:ANDROID_KEYSTORE_PASSWORD",
            "-Pandroid.injected.signing.key.alias=$env:ANDROID_KEYSTORE_ALIAS",
            "-Pandroid.injected.signing.key.password=$env:ANDROID_KEY_PASSWORD"
        )

        & .\gradlew @gradleArguments
        $gradleExitCode = $LASTEXITCODE
        if ($gradleExitCode -ne 0) {
            Write-Host "Gradle failed once; stopping stale daemons and retrying without parallel execution..." -ForegroundColor Yellow
            & .\gradlew --stop
            Start-Sleep -Seconds 2
            & .\gradlew @gradleArguments --no-parallel
            $gradleExitCode = $LASTEXITCODE
        }
        if ($gradleExitCode -ne 0) {
            throw "Gradle release build failed with exit code $gradleExitCode after one controlled retry."
        }
    } finally {
        Pop-Location
    }

    $artifactSources = @{
        aab = Join-Path $projectRoot "android\app\build\outputs\bundle\release\app-release.aab"
        apk = Join-Path $projectRoot "android\app\build\outputs\apk\release\app-release.apk"
    }
    $mappingSource = Join-Path $projectRoot "android\app\build\outputs\mapping\release\mapping.txt"
    $sourceMapSource = Join-Path $projectRoot "android\app\build\generated\sourcemaps\react\release\index.android.bundle.map"

    foreach ($type in $artifactTypes) {
        if (!(Test-Path -LiteralPath $artifactSources[$type])) {
            throw "Build failed: release $type was not generated at '$($artifactSources[$type])'."
        }
    }
    if (!(Test-Path -LiteralPath $mappingSource)) {
        throw "Build failed: R8 mapping.txt was not generated at '$mappingSource'."
    }
    if (!(Test-Path -LiteralPath $sourceMapSource)) {
        throw "Build failed: the JavaScript source map was not generated at '$sourceMapSource'."
    }

    $mappingHeader = (Get-Content -LiteralPath $mappingSource -TotalCount 20) -join "`n"
    if ($mappingHeader -notmatch '(?m)^# compiler: R8\s*$') {
        throw "Build failed: mapping.txt is not a valid R8 mapping file."
    }

    $artifactBaseName = "PlanIt_v$version`_$($build.number)_$date"
    if ($AdsMode -eq "test") { $artifactBaseName = "PlanIt-TestAds_v$version`_$($build.number)_$date" }
    Add-Type -AssemblyName System.IO.Compression.FileSystem

    foreach ($type in $artifactTypes) {
        $artifactDir = Join-Path $buildsDir "$($type.ToUpperInvariant())_$artifactBaseName"
        New-Item -ItemType Directory -Path $artifactDir -Force | Out-Null

        $aabDest = Join-Path $artifactDir "$artifactBaseName.$type"
        $mappingDest = Join-Path $artifactDir "$artifactBaseName-mapping.txt"
        $sourceMapDest = Join-Path $artifactDir "$artifactBaseName-javascript.map"
        $releaseManifestDest = Join-Path $artifactDir "$artifactBaseName.release.json"

        Copy-Item -LiteralPath $artifactSources[$type] -Destination $aabDest -Force
        Copy-Item -LiteralPath $mappingSource -Destination $mappingDest -Force
        Copy-Item -LiteralPath $sourceMapSource -Destination $sourceMapDest -Force

        $bundleArchive = [System.IO.Compression.ZipFile]::OpenRead($aabDest)
        try {
            $embeddedMappingPath = "BUNDLE-METADATA/com.android.tools.build.obfuscation/proguard.map"
            $mappingEmbeddedInBundle = $null -ne $bundleArchive.GetEntry($embeddedMappingPath)
        } finally {
            $bundleArchive.Dispose()
        }

        $releaseManifest = [ordered]@{
            appVersion = $version
            versionCode = $build.versionCode
            buildNumber = $build.number
            artifactType = $type
            adsMode = $AdsMode
            builtAtUtc = (Get-Date).ToUniversalTime().ToString('o')
            r8Enabled = $true
            mappingEmbeddedInBundle = $mappingEmbeddedInBundle
            aab = [ordered]@{
                file = Split-Path -Leaf $aabDest
                sha256 = Get-Sha256 -Path $aabDest
            }
            deobfuscationMapping = [ordered]@{
                file = Split-Path -Leaf $mappingDest
                sha256 = Get-Sha256 -Path $mappingDest
            }
            javascriptSourceMap = [ordered]@{
                file = Split-Path -Leaf $sourceMapDest
                sha256 = Get-Sha256 -Path $sourceMapDest
            }
        }
        $releaseManifest | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $releaseManifestDest -Encoding UTF8

        Write-Host "$type build finished successfully:" -ForegroundColor Green
        Write-Host "  Folder:   $artifactDir" -ForegroundColor Green
        Write-Host "  Bundle:   $(Split-Path -Leaf $aabDest)" -ForegroundColor Green
        Write-Host "  R8 map:   $(Split-Path -Leaf $mappingDest)" -ForegroundColor Green
        Write-Host "  JS map:   $(Split-Path -Leaf $sourceMapDest)" -ForegroundColor Green
        Write-Host "  Manifest: $(Split-Path -Leaf $releaseManifestDest)" -ForegroundColor Green

        if ($type -eq "apk") {
            Write-Host "Keep the matching R8 mapping with this APK for crash deobfuscation." -ForegroundColor Green
        } elseif ($mappingEmbeddedInBundle) {
            Write-Host "The R8 mapping is embedded in the AAB; Play should associate it automatically." -ForegroundColor Green
        } else {
            Write-Host "Upload the matching *-mapping.txt as the ReTrace mapping file for this AAB in Play Console." -ForegroundColor Yellow
        }
    }
} catch {
    Write-Error $_
    exit 1
} finally {
    Set-Location $originalLocation
}
