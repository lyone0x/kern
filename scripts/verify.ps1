# Run from the repository root, after a desktop build has populated frontend/dist.
param([switch]$Desktop, [switch]$UpdatePackages, [switch]$UpdateInstall, [string]$SourceRoot)
$ErrorActionPreference = 'Stop'
$root = if ($SourceRoot) { (Resolve-Path -LiteralPath $SourceRoot).Path } else { Split-Path -Parent $PSScriptRoot }
Push-Location -LiteralPath $root
$oldCGO = $env:CGO_ENABLED
$oldTestSource = $env:KERN_TEST_SOURCE_ROOT
function Run([string]$Program, [string[]]$Arguments) {
  & $Program @Arguments
  if ($LASTEXITCODE -ne 0) { throw "$Program $($Arguments -join ' ') failed ($LASTEXITCODE)" }
}
try {
  $env:CGO_ENABLED = '0'
  $env:KERN_TEST_SOURCE_ROOT = $root
  Run go @('test','-count=1','./...')
  Run go @('vet','./...')
  Run go @('test','-tags','production','./cmd/kern','./internal/update')
  Run go @('mod','tidy','-diff')
  Run npm.cmd @('--prefix','frontend','run','typecheck')
  Run npm.cmd @('--prefix','frontend','test')
  Run node @('--test','scripts/release-version.test.mjs','scripts/release-target.test.mjs','scripts/changelog.test.mjs','scripts/publish-release.test.mjs',(Join-Path $PSScriptRoot 'search-results.test.mjs'),(Join-Path $PSScriptRoot 'update-confirmation.test.mjs'))
  Run powershell.exe @('-NoProfile','-ExecutionPolicy','Bypass','-File','scripts/test-installer-controls.ps1')
  Run node @('scripts/test-agent-install.mjs')
  if ($Desktop) {
    # Single-user IPC: desktop tests must be sequential, each owns its data/profile.
    foreach ($name in @('test-search-ui','test-editor-regressions','test-document-properties','test-hidden-items','test-images','test-editor-context','test-editor-insert','test-agent','test-agent-space','test-agent-tasks','test-task-write-control','test-task-history','test-space-overview','test-space-preservation','test-compact-tabs','test-integration','test-mcp','test-cli','test-ipc')) {
      if ($name -eq 'test-hidden-items') { Run node @((Join-Path $PSScriptRoot 'test-hidden-items.mjs')) }
      else { Run node @("scripts/$name.mjs") }
    }
  }
  # Needs versioned development binaries plus the actual release packages.
  if ($UpdatePackages) { Run node @('scripts/test-update-discovery.mjs') }
  if ($UpdateInstall) { Run powershell.exe @('-NoProfile','-ExecutionPolicy','Bypass','-File',(Join-Path $PSScriptRoot 'test-update-install.ps1'),'-SourceRoot',$root) }
} finally { $env:CGO_ENABLED = $oldCGO; $env:KERN_TEST_SOURCE_ROOT = $oldTestSource; Pop-Location }
