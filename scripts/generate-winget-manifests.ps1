param(
  [string]$PackageIdentifier = "melowmolly2.InkFolio",
  [string]$Publisher = "melowmolly2",
  [string]$RepoSlug = "melowmolly2/inkfolio",
  [string]$InstallerPath = ""
)

$ErrorActionPreference = "Stop"

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$tauriConf = [System.IO.File]::ReadAllText((Join-Path $repoRoot "src-tauri\tauri.conf.json"), $utf8NoBom) | ConvertFrom-Json
$version = [string]$tauriConf.version
$releaseDate = (Get-Date).ToString("yyyy-MM-dd")

if (-not $InstallerPath) {
  $InstallerPath = Join-Path $repoRoot "src-tauri\target\release\bundle\nsis\InkFolio_${version}_x64-setup.exe"
}

if (-not (Test-Path $InstallerPath)) {
  throw "NSIS installer not found at $InstallerPath. Run 'npm run tauri:build -- --bundles nsis' first or pass -InstallerPath."
}

$sha256 = (Get-FileHash -Path $InstallerPath -Algorithm SHA256).Hash.ToUpperInvariant()
$installerUrl = "https://github.com/$RepoSlug/releases/download/v$version/InkFolio_${version}_x64-setup.exe"

$firstLetter = $PackageIdentifier.Substring(0, 1).ToLowerInvariant()
$parts = $PackageIdentifier.Split(".")
$outDir = Join-Path $repoRoot ("store\winget\manifests\$firstLetter\" + ($parts -join "\") + "\$version")
New-Item -ItemType Directory -Force -Path $outDir | Out-Null

$versionManifest = @"
# yaml-language-server: `$schema=https://aka.ms/winget-manifest.version.1.10.0.schema.json

PackageIdentifier: $PackageIdentifier
PackageVersion: $version
DefaultLocale: en-US
ManifestType: version
ManifestVersion: 1.10.0
"@

$installerManifest = @"
# yaml-language-server: `$schema=https://aka.ms/winget-manifest.installer.1.10.0.schema.json

PackageIdentifier: $PackageIdentifier
PackageVersion: $version
InstallerLocale: en-US
Platform:
- Windows.Desktop
MinimumOSVersion: 10.0.19041.0
InstallerType: nullsoft
Scope: user
InstallModes:
- interactive
- silent
UpgradeBehavior: install
ReleaseDate: $releaseDate
Installers:
- Architecture: x64
  InstallerUrl: $installerUrl
  InstallerSha256: $sha256
ManifestType: installer
ManifestVersion: 1.10.0
"@

$localeEnManifest = @"
# yaml-language-server: `$schema=https://aka.ms/winget-manifest.defaultLocale.1.10.0.schema.json

PackageIdentifier: $PackageIdentifier
PackageVersion: $version
PackageLocale: en-US
Publisher: $Publisher
PublisherUrl: https://github.com/$RepoSlug
PublisherSupportUrl: https://github.com/$RepoSlug/issues
PrivacyUrl: https://melowmolly2.github.io/inkfolio/privacy.html
PackageName: InkFolio
PackageUrl: https://melowmolly2.github.io/inkfolio/
License: MIT
ShortDescription: Lightweight handwritten note-taking app with stylus, PDF, and Markdown/KaTeX support.
Description: InkFolio is a fast, local-first handwritten note-taking application supporting low-latency stylus ink, geometric shape recognition, PDF annotation and native Unicode PDF export, Markdown/KaTeX rendering, and local folder synchronization.
Moniker: inkfolio
Tags:
- handwriting
- katex
- markdown
- notes
- pdf
- stylus
- tauri
ReleaseNotesUrl: https://github.com/$RepoSlug/releases/tag/v$version
ManifestType: defaultLocale
ManifestVersion: 1.10.0
"@

$viTemplatePath = Join-Path $repoRoot "store\winget\locale.vi-VN.template.yaml"
$localeViManifest = [System.IO.File]::ReadAllText($viTemplatePath, $utf8NoBom) `
  -replace '__PACKAGE_ID__', $PackageIdentifier `
  -replace '__VERSION__', $version `
  -replace '__PUBLISHER__', $Publisher `
  -replace '__REPO_SLUG__', $RepoSlug

[System.IO.File]::WriteAllText((Join-Path $outDir "$PackageIdentifier.yaml"), $versionManifest, $utf8NoBom)
[System.IO.File]::WriteAllText((Join-Path $outDir "$PackageIdentifier.installer.yaml"), $installerManifest, $utf8NoBom)
[System.IO.File]::WriteAllText((Join-Path $outDir "$PackageIdentifier.locale.en-US.yaml"), $localeEnManifest, $utf8NoBom)
[System.IO.File]::WriteAllText((Join-Path $outDir "$PackageIdentifier.locale.vi-VN.yaml"), $localeViManifest, $utf8NoBom)

Write-Host "WinGet manifests generated at: $outDir" -ForegroundColor Green
Write-Host "Installer URL : $installerUrl"
Write-Host "Installer SHA256: $sha256"
