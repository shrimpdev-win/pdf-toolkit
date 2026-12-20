# Stage pdf-toolkit-cli sidecar (-StageCli) or wrap the freshly built Tauri NSIS installer
# into the Modern Custom WebView2 Setup (tao + wry around the SHA-256 verified NSIS payload).
[CmdletBinding()]
param(
    [switch]$StageCli,
    [string]$SetupPath = "",
    [string]$TargetDir = "",
    [switch]$ReusePayload
)
$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$config = Get-Content -LiteralPath "$root\src-tauri\tauri.conf.json" -Raw -Encoding UTF8 | ConvertFrom-Json
$version = [string]$config.version
$name = [string]$config.productName

if ($StageCli) {
    $cliArgs = @("build", "--release", "-p", "pdf-toolkit-cli", "--manifest-path", "$root\Cargo.toml")
    if (-not [string]::IsNullOrWhiteSpace($TargetDir)) {
        $cliArgs += @("--target-dir", $TargetDir)
    }
    & cargo @cliArgs
    if ($LASTEXITCODE -ne 0) { throw "pdf-toolkit-cli release build failed with exit code $LASTEXITCODE" }
    $cliBase = if (-not [string]::IsNullOrWhiteSpace($TargetDir)) { $TargetDir } else { "$root\target" }
    $cliSrc = Join-Path $cliBase "release\pdf-toolkit-cli.exe"
    if (-not (Test-Path -LiteralPath $cliSrc)) { throw "Built CLI binary missing at $cliSrc" }
    $binDir = "$root\src-tauri\binaries"
    New-Item -ItemType Directory -Path $binDir -Force | Out-Null
    $cliDest = Join-Path $binDir "pdf-toolkit-cli-x86_64-pc-windows-msvc.exe"
    Copy-Item -LiteralPath $cliSrc -Destination $cliDest -Force
    Write-Output "Staged CLI sidecar: $cliDest ($((Get-Item -LiteralPath $cliDest).Length) bytes)"
    if ([string]::IsNullOrWhiteSpace($SetupPath)) {
        return
    }
}

$setupFileName = $name + '_' + $version + '_x64-setup.exe'
if (-not [string]::IsNullOrWhiteSpace($SetupPath)) {
    $setup = $SetupPath
} else {
    $candidates = @()
    if (-not [string]::IsNullOrWhiteSpace($TargetDir)) {
        $candidates += (Join-Path $TargetDir "release\bundle\nsis\$setupFileName")
    } elseif (-not [string]::IsNullOrWhiteSpace($env:CARGO_TARGET_DIR)) {
        $candidates += (Join-Path $env:CARGO_TARGET_DIR "release\bundle\nsis\$setupFileName")
    }
    $candidates += "$root\target\release\bundle\nsis\$setupFileName"
    $candidates += "$root\src-tauri\target\release\bundle\nsis\$setupFileName"

    $found = @($candidates | Select-Object -Unique | Where-Object { Test-Path -LiteralPath $_ })
    if ($found.Count -eq 0) {
        throw "NSIS setup not found for $name $version. Checked: $($candidates -join ', ')"
    }
    if ($found.Count -gt 1) {
        throw "Ambiguous NSIS setups found for $name $version ($($found -join ', ')). Pass -SetupPath explicitly or remove stale target directory."
    }
    $setup = $found[0]
}

$release = "$root\installer\target\release"
$payload = "$release\payload\pdf-toolkit-$version.exe"
$header = "$name Setup"

function Assert-Product([string]$File, [string]$Description) {
    if (-not (Test-Path -LiteralPath $File)) {
        throw "Setup file not found: $File"
    }
    $info = (Get-Item -LiteralPath $File).VersionInfo
    if ($info.ProductVersion -cne $version -or $info.ProductName -cne $name -or $info.FileDescription -cne $Description) {
        throw "Unexpected product, version, or setup type in $File (got ProductName=$($info.ProductName), ProductVersion=$($info.ProductVersion), FileDescription=$($info.FileDescription))"
    }
}

$manifest = "$root\installer\Cargo.toml"
if (-not (Select-String -LiteralPath $manifest -SimpleMatch ('version = "' + $version + '"') -Quiet)) {
    throw "Update installer/Cargo.toml to $version before building."
}

$setupDesc = (Get-Item -LiteralPath $setup).VersionInfo.FileDescription
if ($setupDesc -ceq $header) {
    if (-not $ReusePayload) {
        throw "Target setup at $setup is already wrapped as '$header'. Rebuild raw NSIS via 'npm run tauri build' first, or pass -ReusePayload explicitly."
    }
} else {
    Assert-Product $setup $name
    New-Item -ItemType Directory -Path "$release\payload" -Force | Out-Null
    Copy-Item -LiteralPath $setup -Destination $payload -Force
}
Assert-Product $payload $name

$previous = $env:PDF_TOOLKIT_NSIS_PAYLOAD
try {
    $env:PDF_TOOLKIT_NSIS_PAYLOAD = $payload
    & cargo build --locked --manifest-path $manifest --target-dir "$root\installer\target" --release
    if ($LASTEXITCODE -ne 0) { throw "Custom setup build failed with exit code $LASTEXITCODE" }
} finally {
    $env:PDF_TOOLKIT_NSIS_PAYLOAD = $previous
}

$launcher = "$release\pdf-toolkit-setup.exe"
Assert-Product $launcher $header
$hash = (Get-FileHash -LiteralPath $payload -Algorithm SHA256).Hash.ToLowerInvariant()
if (-not [Text.Encoding]::ASCII.GetString([IO.File]::ReadAllBytes($launcher)).Contains($hash)) {
    throw "Setup is missing the verified NSIS payload digest."
}

$stagedTarget = "$setup.new"
Copy-Item -LiteralPath $launcher -Destination $stagedTarget -Force
Assert-Product $stagedTarget $header
Move-Item -LiteralPath $stagedTarget -Destination $setup -Force
Write-Output "Custom WebView2 setup ready at $setup (payload sha256=$hash)"
