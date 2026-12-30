param(
  [string]$IdentityName = $(if ($env:MSIX_IDENTITY_NAME) { $env:MSIX_IDENTITY_NAME } else { "melowmolly.InkFolioNotes" }),
  [string]$Publisher = $(if ($env:MSIX_PUBLISHER) { $env:MSIX_PUBLISHER } else { "CN=4C5E5E84-DD49-4F0B-8046-2A0A801AF87F" }),
  [string]$PublisherDisplayName = $(if ($env:MSIX_PUBLISHER_DISPLAY_NAME) { $env:MSIX_PUBLISHER_DISPLAY_NAME } else { "melowmolly" }),
  [switch]$SkipBuild
)

$ErrorActionPreference = "Stop"

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$tauriConfPath = Join-Path $repoRoot "src-tauri\tauri.conf.json"
$tauriConf = Get-Content $tauriConfPath -Raw | ConvertFrom-Json
$version = [string]$tauriConf.version
$msixVersion = if ($version -match '^\d+\.\d+\.\d+$') { "$version.0" } else { $version }

if (-not $SkipBuild) {
  Write-Host "Building release binary (inkfolio.exe)..." -ForegroundColor Cyan
  Push-Location $repoRoot
  try {
    npm run tauri -- build --no-bundle --config src-tauri/tauri.microsoftstore.conf.json
    if ($LASTEXITCODE -ne 0) {
      throw "Tauri release build failed with exit code $LASTEXITCODE"
    }
  } finally {
    Pop-Location
  }
}

$exePath = Join-Path $repoRoot "src-tauri\target\release\inkfolio.exe"
if (-not (Test-Path $exePath)) {
  throw "Release binary not found at $exePath. Run without -SkipBuild first."
}

$makeAppx = Get-ChildItem "C:\Program Files (x86)\Windows Kits\10\bin\*\x64\makeappx.exe" -ErrorAction SilentlyContinue |
  Sort-Object FullName -Descending |
  Select-Object -First 1

if (-not $makeAppx) {
  throw "makeappx.exe not found. Install the Windows 10/11 SDK to package MSIX."
}

$stageDir = Join-Path $repoRoot "src-tauri\target\release\bundle\msix-stage"
$assetsDir = Join-Path $stageDir "Assets"
$outDir = Join-Path $repoRoot "src-tauri\target\release\bundle\msix"
$outMsix = Join-Path $outDir "InkFolio_${version}_x64.msix"

if (Test-Path $stageDir) { Remove-Item -Recurse -Force $stageDir }
New-Item -ItemType Directory -Force -Path $assetsDir | Out-Null
New-Item -ItemType Directory -Force -Path $outDir | Out-Null

Copy-Item $exePath (Join-Path $stageDir "inkfolio.exe")

$iconsSrc = Join-Path $repoRoot "src-tauri\icons"
$requiredIcons = @(
  "StoreLogo.png",
  "Square44x44Logo.png",
  "Square71x71Logo.png",
  "Square150x150Logo.png"
)
foreach ($icon in $requiredIcons) {
  $srcFile = Join-Path $iconsSrc $icon
  if (-not (Test-Path $srcFile)) {
    throw "Missing required Store icon: $srcFile"
  }
  Copy-Item $srcFile (Join-Path $assetsDir $icon)
}

$templatePath = Join-Path $repoRoot "store\msix\AppxManifest.template.xml"
$manifestContent = (Get-Content $templatePath -Raw) `
  -replace '__MSIX_IDENTITY_NAME__', $IdentityName `
  -replace '__MSIX_PUBLISHER__', $Publisher `
  -replace '__MSIX_PUBLISHER_DISPLAY_NAME__', $PublisherDisplayName `
  -replace '__MSIX_VERSION__', $msixVersion

Set-Content -Path (Join-Path $stageDir "AppxManifest.xml") -Value $manifestContent -Encoding UTF8

Write-Host "Packing MSIX with $($makeAppx.FullName)..." -ForegroundColor Cyan
& $makeAppx.FullName pack /d $stageDir /p $outMsix /o
if ($LASTEXITCODE -ne 0) {
  throw "makeappx.exe failed with exit code $LASTEXITCODE"
}

$info = Get-Item $outMsix
Write-Host "MSIX package ready: $($info.FullName) ($($info.Length) bytes)" -ForegroundColor Green
if ($Publisher -like "*InkFolio*" -or $Publisher -eq "CN=00000000-0000-0000-0000-000000000000") {
  Write-Host "NOTE: Before uploading to Microsoft Partner Center, pass your real Partner Center -IdentityName and -Publisher (CN=...) values." -ForegroundColor Yellow
}
