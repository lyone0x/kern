# Run from the repository root, after a desktop build has populated frontend/dist.
param([switch]$Desktop)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Push-Location -LiteralPath $root
$oldCGO = $env:CGO_ENABLED
function Run([string]$Program, [string[]]$Arguments) {
  & $Program @Arguments
  if ($LASTEXITCODE -ne 0) { throw "$Program $($Arguments -join ' ') failed ($LASTEXITCODE)" }
}
try {
  $env:CGO_ENABLED = '0'
  Run go @('test','-count=1','./...')
  Run go @('vet','./...')
  Run go @('mod','tidy','-diff')
  Run npm.cmd @('--prefix','frontend','run','typecheck')
  Run npm.cmd @('--prefix','frontend','test')
  Run node @('--test','scripts/release-version.test.mjs','scripts/release-target.test.mjs','scripts/changelog.test.mjs','scripts/publish-release.test.mjs')
  Run powershell.exe @('-NoProfile','-ExecutionPolicy','Bypass','-File','scripts/test-installer-controls.ps1')
  Run node @('scripts/test-agent-install.mjs')
  if ($Desktop) {
    # Single-user IPC: desktop tests must be sequential, each owns its data/profile.
    foreach ($name in @('test-search-ui','test-editor-regressions','test-agent','test-agent-space','test-mcp','test-cli','test-ipc')) {
      Run node @("scripts/$name.mjs")
    }
  }
} finally { $env:CGO_ENABLED = $oldCGO; Pop-Location }
