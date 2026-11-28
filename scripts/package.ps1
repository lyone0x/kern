# Optional distribution step; never copy user settings, notes, logs or WebView profiles.
param([string]$Nsis = $env:KERN_NSIS, [string]$Version = $env:KERN_VERSION)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Push-Location -LiteralPath $root
$tmp = Join-Path ([IO.Path]::GetTempPath()) ('kern-pkg-' + [guid]::NewGuid())
try {
  foreach ($exe in @('kern.exe','kern-cli.exe')) {
    $stamp = (& go version -m "dist/$exe" | Out-String)
    if ($LASTEXITCODE -ne 0 -or $stamp -notmatch 'GOOS=windows\b' -or $stamp -notmatch 'GOARCH=amd64\b' -or $stamp -notmatch 'CGO_ENABLED=0\b') { throw "Not a Windows x64 pure-Go executable: $exe" }
    if ($exe -eq 'kern.exe' -and $stamp -notmatch '-tags=production\b') { throw 'Run make build first; do not package a development host.' }
  }
  $cliInfo = (& .\dist\kern-cli.exe --version | ConvertFrom-Json)
  if ($LASTEXITCODE -ne 0 -or -not $cliInfo.ok) { throw 'Cannot read built CLI version' }
  if (-not $Version) { $Version = $cliInfo.data.version }
  $versionInfo = (& node scripts/release-version.mjs $Version | ConvertFrom-Json)
  if ($LASTEXITCODE -ne 0) { throw 'Invalid package version' }
  $version = $versionInfo.version
  $product = (Get-Item dist/kern.exe).VersionInfo.ProductVersion
  if ($product -ne $version -or $cliInfo.data.version -ne $version) { throw "Inconsistent built/package versions: $product / $($cliInfo.data.version) / $version" }
  if (-not $versionInfo.prerelease) {
    if (-not $Nsis) { $Nsis = (Get-Command makensis.exe -ErrorAction Stop).Source }
    $Nsis = (Resolve-Path -LiteralPath $Nsis).Path
  }
  New-Item -ItemType Directory $tmp | Out-Null
  $bundle = Join-Path $tmp 'portable'
  New-Item -ItemType Directory $bundle | Out-Null
  Copy-Item -LiteralPath dist/kern.exe,dist/kern-cli.exe -Destination $bundle
  # Ship only the public integration payload, never the developer docs tree.
  foreach ($file in @('LICENSE','skills/kern/SKILL.md','skills/kern/SKILL.zn.md','integrations/install-agent.ps1','guide/AGENT_SETUP.md','guide/AGENT_SETUP.en.md','guide/RELEASE_NOTES.md','guide/RELEASE_NOTES.en.md')) {
    $destination = Join-Path $bundle $file
    $null = New-Item -ItemType Directory -Path (Split-Path -Parent $destination) -Force
    Copy-Item -LiteralPath $file -Destination $destination
  }
  New-Item -ItemType File (Join-Path $bundle 'portable.flag') | Out-Null
  $base = "Kern-$version-windows-amd64"
  Compress-Archive -Path (Join-Path $bundle '*') -DestinationPath (Join-Path $tmp "$base-portable.zip")
  $files = @()
  if (-not $versionInfo.prerelease) {
    # portable.flag belongs only in the ZIP. Setup keeps normal AppData storage.
    Remove-Item -LiteralPath (Join-Path $bundle 'portable.flag')
    & ./scripts/build-installer.ps1 -Payload $bundle -Output "$tmp/$base-setup.exe" -Version $version -Nsis $Nsis
    $files += "$base-setup.exe"
  }
  $files += "$base-portable.zip"
  $hashes = foreach ($file in $files) {
    $sha = [Security.Cryptography.SHA256]::Create()
    $stream = [IO.File]::OpenRead((Join-Path $tmp $file))
    try { $h = ([BitConverter]::ToString($sha.ComputeHash($stream))).Replace('-','').ToLowerInvariant(); "$h  $file" }
    finally { $stream.Dispose(); $sha.Dispose() }
  }
  # Internal build/publish verification only; the manifest is not uploaded to
  # GitHub Releases. Keep LF so the same bytes can be checked on either OS.
  [IO.File]::WriteAllText((Join-Path $tmp "$base.sha256"), (($hashes -join "`n") + "`n"), [Text.Encoding]::ASCII)
  & node -e "require('node:fs').rmSync('release', { recursive: true, force: true })"
  if ($LASTEXITCODE -ne 0) { throw 'Cannot clean release/' }
  New-Item -ItemType Directory release | Out-Null
  foreach ($file in $files + "$base.sha256") { Copy-Item -LiteralPath (Join-Path $tmp $file) -Destination release -Force }
  Write-Output "Built release/: $($files -join ', '), $base.sha256"
} finally {
  if (Test-Path -LiteralPath $tmp) { Remove-Item -Recurse -Force -LiteralPath $tmp }
  Pop-Location
}
