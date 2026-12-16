$ErrorActionPreference = "Stop"

function ConvertTo-BashSingleQuoted {
    param([Parameter(Mandatory = $true)][AllowEmptyString()][string]$Value)
    return "'" + ($Value -replace "'", "'\''") + "'"
}

$repoRoot = Split-Path -Parent $PSScriptRoot
$sdkRoot = if ($env:ANDROID_SDK_ROOT) { $env:ANDROID_SDK_ROOT } elseif ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { "$env:LOCALAPPDATA\Android\Sdk" }
$androidJar = Get-ChildItem "$sdkRoot\platforms\android-*\android.jar" -ErrorAction SilentlyContinue |
    Where-Object { $_.Directory.Name -match '^android-(\d+(?:\.\d+)?)$' -and [int]($Matches[1].Split('.')[0]) -ge 29 } |
    Sort-Object {
        $ver = $_.Directory.Name -replace '^android-', ''
        if ($ver -notmatch '\.') { $ver = "$ver.0" }
        [version]$ver
    } -Descending |
    Select-Object -First 1 -ExpandProperty FullName
$d8Bat = Get-ChildItem "$sdkRoot\build-tools\*\d8.bat" -ErrorAction SilentlyContinue |
    Where-Object { ($_.Directory.Name -replace '-.*$', '') -match '^\d+(\.\d+){1,3}$' } |
    Sort-Object { [version]($_.Directory.Name -replace '-.*$', '') } -Descending |
    Select-Object -First 1 -ExpandProperty FullName
if (-not $androidJar) { throw "No android.jar (API >= 29) found under $sdkRoot\platforms" }
if (-not $d8Bat) { throw "No d8.bat found under $sdkRoot\build-tools" }

Write-Host "==> [1/4] Compiling SurfaceHost DEX jar..."
$surfaceClasses = Join-Path $repoRoot "target\surface-host\classes"
$surfaceJar = Join-Path $repoRoot "target\surface-host\bootvine-surface.jar"
if (Test-Path $surfaceClasses) { Remove-Item -Recurse -Force $surfaceClasses }
New-Item -ItemType Directory -Force -Path $surfaceClasses | Out-Null

& javac --release 11 -encoding UTF-8 -cp $androidJar -d $surfaceClasses (Join-Path $repoRoot "android-surface-host\src\bootvine\SurfaceHost.java")
if ($LASTEXITCODE -ne 0) { throw "javac failed with exit code $LASTEXITCODE" }

$compiledClasses = @(Get-ChildItem -Recurse -Filter "*.class" $surfaceClasses | ForEach-Object { $_.FullName })
if ($compiledClasses.Count -eq 0) { throw "javac produced no .class files" }
& $d8Bat --min-api 29 --lib $androidJar --output $surfaceJar $compiledClasses
if ($LASTEXITCODE -ne 0) { throw "d8 failed with exit code $LASTEXITCODE" }

Write-Host "==> [2/4] Preparing Nerd Font asset & running Rust clippy, tests, and multi-ABI builds in WSL2..."
$wslRepoRoot = & wsl -e wslpath -a $repoRoot
if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($wslRepoRoot)) {
    throw "wslpath failed for repo root with exit code $LASTEXITCODE"
}
$wslRepoRoot = "$wslRepoRoot".Trim()

$wslSdkRoot = & wsl -e wslpath -a $sdkRoot
if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($wslSdkRoot)) {
    throw "wslpath failed for Android SDK root with exit code $LASTEXITCODE"
}
$wslSdkRoot = "$wslSdkRoot".Trim()

$quotedPrepScript = ConvertTo-BashSingleQuoted "$wslRepoRoot/scripts/prepare-ci-assets.sh"
$quotedBuildScript = ConvertTo-BashSingleQuoted "$wslRepoRoot/scripts/build-android-module.sh"
$quotedSdkRoot = ConvertTo-BashSingleQuoted $wslSdkRoot
$buildEnvParts = @("ANDROID_SDK_ROOT=$quotedSdkRoot")
if (-not [string]::IsNullOrWhiteSpace($env:STRIP_WEBUI_DEMO)) {
    $buildEnvParts += "STRIP_WEBUI_DEMO=$(ConvertTo-BashSingleQuoted $env:STRIP_WEBUI_DEMO)"
}
if (-not [string]::IsNullOrWhiteSpace($env:BOOTVINE_BUILD_CHANNEL)) {
    $buildEnvParts += "BOOTVINE_BUILD_CHANNEL=$(ConvertTo-BashSingleQuoted $env:BOOTVINE_BUILD_CHANNEL)"
}
if (-not [string]::IsNullOrWhiteSpace($env:BOOTVINE_BUILD_COMMIT)) {
    $buildEnvParts += "BOOTVINE_BUILD_COMMIT=$(ConvertTo-BashSingleQuoted $env:BOOTVINE_BUILD_COMMIT)"
}
if (-not [string]::IsNullOrWhiteSpace($env:BOOTVINE_BUILD_SIGN_KEY_FILE)) {
    $wslKeyFile = & wsl -e wslpath -a $env:BOOTVINE_BUILD_SIGN_KEY_FILE
    if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($wslKeyFile)) {
        throw "wslpath failed for BOOTVINE_BUILD_SIGN_KEY_FILE with exit code $LASTEXITCODE"
    }
    $buildEnvParts += "BOOTVINE_BUILD_SIGN_KEY_FILE=$(ConvertTo-BashSingleQuoted ("$wslKeyFile".Trim()))"
}
$buildEnvPrefix = $buildEnvParts -join " "
$forwardArgs = ($args | ForEach-Object { ConvertTo-BashSingleQuoted ([string]$_) }) -join " "
$wslCmd = "SKIP_SURFACE_HOST_BUILD=1 bash $quotedPrepScript && $buildEnvPrefix bash $quotedBuildScript"
if ($forwardArgs) {
    $wslCmd = "$wslCmd $forwardArgs"
}
& wsl -e bash -c $wslCmd
if ($LASTEXITCODE -ne 0) { throw "WSL build failed with exit code $LASTEXITCODE" }
Write-Host "==> [4/4] Done! Module ZIP packaged in dist\"
