$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent $PSScriptRoot
$sdkRoot = if ($env:ANDROID_SDK_ROOT) { $env:ANDROID_SDK_ROOT } elseif ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { "$env:LOCALAPPDATA\Android\Sdk" }
$androidJar = Join-Path $sdkRoot "platforms\android-36\android.jar"
$d8Bat = Join-Path $sdkRoot "build-tools\36.0.0\d8.bat"

Write-Host "==> [1/4] Compiling SurfaceHost DEX jar..."
$surfaceClasses = Join-Path $repoRoot "target\surface-host\classes"
$surfaceJar = Join-Path $repoRoot "target\surface-host\bootvine-surface.jar"
if (Test-Path $surfaceClasses) { Remove-Item -Recurse -Force $surfaceClasses }
New-Item -ItemType Directory -Force -Path $surfaceClasses | Out-Null

& javac --release 11 -cp $androidJar -d $surfaceClasses (Join-Path $repoRoot "android-surface-host\src\bootvine\SurfaceHost.java")
if ($LASTEXITCODE -ne 0) { throw "javac failed with exit code $LASTEXITCODE" }

$compiledClasses = Get-ChildItem -Recurse -Filter "*.class" $surfaceClasses | ForEach-Object { $_.FullName }
& $d8Bat --min-api 33 --lib $androidJar --output $surfaceJar $compiledClasses
if ($LASTEXITCODE -ne 0) { throw "d8 failed with exit code $LASTEXITCODE" }

Write-Host "==> [2/4] Running Rust clippy, unit tests, and ARM64 Android release build in WSL2..."
$wslRepoRoot = (& wsl -e wslpath -a $repoRoot).Trim()
$wslSdkRoot = (& wsl -e wslpath -a $sdkRoot).Trim()
& wsl -e bash -c "sed -i 's/\r$//' '$wslRepoRoot/scripts/build-android-module.sh' && ANDROID_SDK_ROOT='$wslSdkRoot' bash '$wslRepoRoot/scripts/build-android-module.sh'"
if ($LASTEXITCODE -ne 0) { throw "WSL build failed with exit code $LASTEXITCODE" }
Write-Host "==> [4/4] Done! Output at dist\bootvine-android-v0.1.2-arm64.zip"
