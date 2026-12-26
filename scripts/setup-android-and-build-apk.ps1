$ErrorActionPreference = 'Stop'

$Root = Split-Path -Parent $PSScriptRoot
$ToolRoot = Join-Path $Root '.toolchains'
$JdkDir = Join-Path $ToolRoot 'jdk21'
$AndroidSdk = Join-Path $ToolRoot 'android-sdk'
$MobileDir = Join-Path $Root 'packages\mobile-ui'
$ReleaseDir = Join-Path $Root 'release'

New-Item -ItemType Directory -Force -Path $ToolRoot, $AndroidSdk, $ReleaseDir | Out-Null

# 1. Portable Eclipse Temurin JDK 21 (no admin required)
$JavaExe = Get-ChildItem -Path $JdkDir -Recurse -Filter 'java.exe' -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $JavaExe) {
  Write-Host '[1/5] Downloading Portable OpenJDK 21 (Adoptium Temurin)...'
  $JdkZip = Join-Path $ToolRoot 'jdk21.zip'
  $JdkUrl = 'https://api.adoptium.net/v3/binary/latest/21/ga/windows/x64/jdk/hotspot/normal/eclipse'
  curl.exe --ssl-no-revoke -L -f -o $JdkZip $JdkUrl
  if ($LASTEXITCODE -ne 0) { throw 'Failed to download JDK 21' }
  New-Item -ItemType Directory -Force -Path $JdkDir | Out-Null
  Expand-Archive -Path $JdkZip -DestinationPath $JdkDir -Force
  Remove-Item $JdkZip -Force -ErrorAction SilentlyContinue
  $JavaExe = Get-ChildItem -Path $JdkDir -Recurse -Filter 'java.exe' | Select-Object -First 1
}
$JavaHome = Split-Path (Split-Path $JavaExe.FullName -Parent) -Parent
$env:JAVA_HOME = $JavaHome
$env:PATH = "$JavaHome\bin;$env:PATH"
Write-Host "JAVA_HOME=$JavaHome"
& java -version

# 2. Android Command-Line Tools (no Android Studio needed)
$SdkManager = Join-Path $AndroidSdk 'cmdline-tools\latest\bin\sdkmanager.bat'
if (-not (Test-Path $SdkManager)) {
  Write-Host '[2/5] Downloading Google Android Command-Line Tools...'
  $CmdZip = Join-Path $ToolRoot 'cmdline-tools.zip'
  $CmdUrls = @(
    'https://dl.google.com/android/repository/commandlinetools-win-11076708_latest.zip',
    'https://dl.google.com/android/repository/commandlinetools-win-13114758_latest.zip',
    'https://dl.google.com/android/repository/commandlinetools-win_latest.zip'
  )
  $downloaded = $false
  foreach ($u in $CmdUrls) {
    Write-Host "Trying $u ..."
    curl.exe --ssl-no-revoke -L -f -o $CmdZip $u
    if ($LASTEXITCODE -eq 0 -and (Test-Path $CmdZip) -and ((Get-Item $CmdZip).Length -gt 10000000)) {
      $downloaded = $true
      break
    }
  }
  if (-not $downloaded) { throw 'Failed to download Android cmdline-tools' }
  $TempExtract = Join-Path $ToolRoot 'cmdline-extract'
  if (Test-Path $TempExtract) { Remove-Item $TempExtract -Recurse -Force }
  Expand-Archive -Path $CmdZip -DestinationPath $TempExtract -Force
  Remove-Item $CmdZip -Force -ErrorAction SilentlyContinue
  New-Item -ItemType Directory -Force -Path (Join-Path $AndroidSdk 'cmdline-tools') | Out-Null
  $LatestDir = Join-Path $AndroidSdk 'cmdline-tools\latest'
  if (Test-Path $LatestDir) { Remove-Item $LatestDir -Recurse -Force }
  Move-Item (Join-Path $TempExtract 'cmdline-tools') $LatestDir
  Remove-Item $TempExtract -Recurse -Force -ErrorAction SilentlyContinue
}

$env:ANDROID_HOME = $AndroidSdk
$env:ANDROID_SDK_ROOT = $AndroidSdk
$env:PATH = "$AndroidSdk\cmdline-tools\latest\bin;$AndroidSdk\platform-tools;$env:PATH"

# 3. Install Android API 35 platform & build-tools
Write-Host '[3/5] Installing Android SDK Platform 35 & Build Tools...'
$YesInput = (("y`n") * 40)
$YesInput | & $SdkManager --sdk_root=$AndroidSdk --licenses | Out-Null
$YesInput | & $SdkManager --sdk_root=$AndroidSdk "platform-tools" "platforms;android-35" "build-tools;35.0.0"
if ($LASTEXITCODE -ne 0) { throw 'sdkmanager install failed' }

# 4. Initialize Capacitor Android native project & sync web bundle
Write-Host '[4/5] Initializing & Syncing Capacitor Android project...'
Set-Location $MobileDir
if (-not (Test-Path (Join-Path $MobileDir 'android'))) {
  & npx cap add android
  if ($LASTEXITCODE -ne 0) { throw 'cap add android failed' }
}
& npx cap sync android
if ($LASTEXITCODE -ne 0) { throw 'cap sync android failed' }

# Patch AndroidManifest.xml to allow LAN HTTP cleartext + camera + mic permissions
$ManifestPath = Join-Path $MobileDir 'android\app\src\main\AndroidManifest.xml'
$Manifest = Get-Content $ManifestPath -Raw -Encoding UTF8
if ($Manifest -notmatch 'usesCleartextTraffic') {
  $Manifest = $Manifest -replace '<application\b', '<application android:usesCleartextTraffic="true"'
}
$ExtraPerms = @(
  'android.permission.ACCESS_NETWORK_STATE',
  'android.permission.CAMERA',
  'android.permission.RECORD_AUDIO'
)
foreach ($perm in $ExtraPerms) {
  if ($Manifest -notmatch [regex]::Escape($perm)) {
    $Manifest = $Manifest -replace '</manifest>', "    <uses-permission android:name=`"$perm`" />`r`n</manifest>"
  }
}
Set-Content -Path $ManifestPath -Value $Manifest -Encoding UTF8

# Copy custom BridgeDeck icon into Android mipmap folders
$SrcIcon = Join-Path $MobileDir 'public\icon-256.png'
if (Test-Path $SrcIcon) {
  $ResDir = Join-Path $MobileDir 'android\app\src\main\res'
  Get-ChildItem -Path $ResDir -Directory -Filter 'mipmap-*' | ForEach-Object {
    foreach ($fn in @('ic_launcher.png', 'ic_launcher_round.png', 'ic_launcher_foreground.png')) {
      $dst = Join-Path $_.FullName $fn
      if (Test-Path $dst) { Copy-Item $SrcIcon $dst -Force }
    }
  }
}

# Write local.properties with escaped SDK path
$EscSdk = $AndroidSdk.Replace('\', '\\')
Set-Content -Path (Join-Path $MobileDir 'android\local.properties') -Value "sdk.dir=$EscSdk" -Encoding ASCII

# 5. Compile installable Android APK (signed debug APK ready for direct sideloading!)
Write-Host '[5/5] Compiling Android APK with Gradle...'
Set-Location (Join-Path $MobileDir 'android')
& .\gradlew.bat assembleDebug --no-daemon
if ($LASTEXITCODE -ne 0) { throw 'Gradle assembleDebug failed' }

$BuiltApk = Join-Path $MobileDir 'android\app\build\outputs\apk\debug\app-debug.apk'
if (-not (Test-Path $BuiltApk)) { throw "APK not found at $BuiltApk" }

$FinalApk = Join-Path $ReleaseDir 'BridgeDeck-Android.apk'
Copy-Item $BuiltApk $FinalApk -Force
Write-Host "`n✅ Android APK built successfully: $FinalApk"
