$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent $PSScriptRoot
$sdkRoot = if ($env:ANDROID_SDK_ROOT) { $env:ANDROID_SDK_ROOT } elseif ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { "$env:LOCALAPPDATA\Android\Sdk" }
$androidJar = Get-ChildItem "$sdkRoot\platforms\android-*\android.jar" -ErrorAction SilentlyContinue |
    Sort-Object { [version](($_.Directory.Name -replace '^android-', '') -replace '^(\d+)$', '$1.0') } -Descending |
    Select-Object -First 1 -ExpandProperty FullName
$d8Bat = Get-ChildItem "$sdkRoot\build-tools\*\d8.bat" -ErrorAction SilentlyContinue |
    Sort-Object { [version]($_.Directory.Name -replace '-.*$', '') } -Descending |
    Select-Object -First 1 -ExpandProperty FullName
if (-not $androidJar) { throw "No android.jar found under $sdkRoot\platforms" }
if (-not $d8Bat) { throw "No d8.bat found under $sdkRoot\build-tools" }

Write-Host "==> [1/4] Compiling SurfaceHost DEX jar..."
$surfaceClasses = Join-Path $repoRoot "target\surface-host\classes"
$surfaceJar = Join-Path $repoRoot "target\surface-host\bootvine-surface.jar"
if (Test-Path $surfaceClasses) { Remove-Item -Recurse -Force $surfaceClasses }
New-Item -ItemType Directory -Force -Path $surfaceClasses | Out-Null

& javac --release 11 -cp $androidJar -d $surfaceClasses (Join-Path $repoRoot "android-surface-host\src\bootvine\SurfaceHost.java")
if ($LASTEXITCODE -ne 0) { throw "javac failed with exit code $LASTEXITCODE" }

$compiledClasses = Get-ChildItem -Recurse -Filter "*.class" $surfaceClasses | ForEach-Object { $_.FullName }
& $d8Bat --min-api 29 --lib $androidJar --output $surfaceJar $compiledClasses
if ($LASTEXITCODE -ne 0) { throw "d8 failed with exit code $LASTEXITCODE" }

Write-Host "==> [2/4] Preparing Nerd Font asset & running Rust clippy, tests, and multi-ABI builds in WSL2..."
$wslRepoRoot = (& wsl -e wslpath -a $repoRoot).Trim()
$wslSdkRoot = (& wsl -e wslpath -a $sdkRoot).Trim()
$forwardArgs = ($args | ForEach-Object { "'$_'" }) -join " "
& wsl -e bash -c "sed -i 's/\r$//' '$wslRepoRoot/scripts/'*.sh && SKIP_SURFACE_HOST_BUILD=1 bash '$wslRepoRoot/scripts/prepare-ci-assets.sh' && ANDROID_SDK_ROOT='$wslSdkRoot' bash '$wslRepoRoot/scripts/build-android-module.sh' $forwardArgs"
if ($LASTEXITCODE -ne 0) { throw "WSL build failed with exit code $LASTEXITCODE" }
Write-Host "==> [4/4] Done! Module ZIP packaged in dist\"
