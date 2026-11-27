param([switch]$Development, [switch]$CleanOnly, [string]$Version = $env:KERN_VERSION)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Push-Location -LiteralPath $root
$previousCGO = $env:CGO_ENABLED
$previousToolchain = $env:GOTOOLCHAIN
$previousVersion = $env:KERN_VERSION
$resources = Join-Path ([IO.Path]::GetTempPath()) ('kern-resources-' + [guid]::NewGuid())
try {
  if (-not $Version) { $Version = (Get-Content -Raw frontend/package.json | ConvertFrom-Json).version }
  $versionInfo = (& node scripts/release-version.mjs $Version $resources | ConvertFrom-Json)
  if ($LASTEXITCODE -ne 0) { throw 'Invalid release version' }
  $env:KERN_VERSION = $versionInfo.version
  # dist/ is disposable; never clean frontend/dist, bin, or application data elsewhere.
  # Node's rm removes directory links themselves rather than descending into their targets.
  & node -e "require('node:fs').rmSync('dist', { recursive: true, force: true })"
  if ($LASTEXITCODE -ne 0) { throw 'Cannot clean dist/. Close executables running from it and retry.' }
  if ($CleanOnly) { return }
  $env:CGO_ENABLED = '0'
  if ((-not (Test-Path -LiteralPath 'frontend/node_modules/.bin/vite.cmd')) -or (-not (Test-Path -LiteralPath 'frontend/node_modules/@resvg/resvg-js'))) {
    & npm.cmd --prefix frontend ci --include=dev
    if ($LASTEXITCODE -ne 0) { throw 'Frontend dependency installation failed' }
  }
  # On a fresh checkout binding generation loads the Go package before Vite
  # has produced its embed tree. Vite replaces this placeholder on build.
  if (-not (Test-Path -LiteralPath 'frontend/dist/index.html')) {
    New-Item -ItemType Directory -Force frontend/dist | Out-Null
    New-Item -ItemType File -Force frontend/dist/.bindings-placeholder | Out-Null
  }
  # Resolve the pinned SDK module, not a guessed nested cmd/wails3 module.
  # `go run pkg@version` probes that nonexistent module over the network even
  # when the correct SDK and all its dependencies are already in the cache.
  & go mod download github.com/wailsapp/wails/v3
  if ($LASTEXITCODE -ne 0) { throw 'Wails SDK download failed' }
  $sdk = (& go list -m -f '{{.Dir}}' github.com/wailsapp/wails/v3)
  if ($LASTEXITCODE -ne 0 -or !$sdk) { throw 'Cannot locate pinned Wails SDK' }
  $generator = Join-Path ([IO.Path]::GetTempPath()) ("kern-bind-" + [guid]::NewGuid() + '.exe')
  try {
    $env:GOTOOLCHAIN = 'local' # honor the project's installed Go, not the SDK author's preferred patch
    & go -C $sdk build -mod=readonly -o $generator ./cmd/wails3
    if ($LASTEXITCODE -ne 0) { throw 'Cannot build Wails binding generator' }
    & $generator generate bindings -ts -d frontend/bindings ./cmd/kern
    if ($LASTEXITCODE -ne 0) { throw 'Binding generation failed' }
    $arch = (& go env GOARCH).Trim()
    $icon = Join-Path ([IO.Path]::GetTempPath()) ("kern-icon-" + [guid]::NewGuid() + '.ico')
    $resource = "cmd/kern/rsrc_windows_$arch.syso"
    try {
      & node scripts/windows-icon.mjs $icon
      if ($LASTEXITCODE -ne 0) { throw 'Cannot render multi-frame icon' }
      & $generator generate syso -arch $arch -manifest (Join-Path $resources 'kern.manifest') -info (Join-Path $resources 'info.json') -icon $icon -out $resource
      if ($LASTEXITCODE -ne 0) { throw 'Cannot generate Windows resources' }
    } finally { Remove-Item -Force -LiteralPath $icon -ErrorAction SilentlyContinue }
  } finally { Remove-Item -Force -LiteralPath $generator -ErrorAction SilentlyContinue }
  & npm.cmd --prefix frontend run build:desktop
  if ($LASTEXITCODE -ne 0) { throw 'Desktop frontend build failed' }
  New-Item -ItemType Directory dist | Out-Null
  $flags = @('-trimpath')
  $versionLink = '-X github.com/lyone0x/kern/internal/buildinfo.Version=' + $versionInfo.version
  $guiLink = "-H=windowsgui $versionLink"; $cliLink = $versionLink
  if (-not $Development) { $flags += '-tags=production'; $guiLink += ' -s -w'; $cliLink += ' -s -w' }
  & go build @flags "-ldflags=$guiLink" -o dist/kern.exe ./cmd/kern
  if ($LASTEXITCODE -ne 0) { throw 'Desktop host build failed' }
  & go build -trimpath "-ldflags=$cliLink" -o dist/kern-cli.exe ./cmd/kern-cli
  if ($LASTEXITCODE -ne 0) { throw 'Console build failed' }
  Write-Output 'Built dist/kern.exe and dist/kern-cli.exe'
} finally {
  if (Test-Path -LiteralPath $resources) { Remove-Item -Recurse -Force -LiteralPath $resources }
  $env:KERN_VERSION = $previousVersion
  $env:GOTOOLCHAIN = $previousToolchain
  $env:CGO_ENABLED = $previousCGO
  Pop-Location
}
