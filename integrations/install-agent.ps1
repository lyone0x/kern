# Install Kern's Agent Skill for the current user, or print a local MCP config.
# Works standalone (downloads from the selected Git ref) and offline from a bundle.
# Does not install Kern itself, modify agent settings, or authorize note folders.
[CmdletBinding()]
param(
  [ValidateSet('codex','claude','pi','custom')][string]$Agent = 'codex',
  [string]$CliPath,
  [string]$SkillsDir,
  [ValidatePattern('^[A-Za-z0-9][A-Za-z0-9._-]*$')][string]$Ref = 'main',
  [string]$SourceRoot,
  [switch]$Force,
  [switch]$PrintMcpConfig
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if ($env:OS -ne 'Windows_NT') { throw 'Kern currently requires native Windows. Run this script in Windows PowerShell.' }
$utf8 = New-Object Text.UTF8Encoding($false)
# Keep generated JSON/TOML paths readable by UTF-8 clients, including PS 5.1.
[Console]::OutputEncoding = $utf8
$bundleRoot = Split-Path -Parent $PSScriptRoot
function Quote-PS([string]$Text) { return "'" + $Text.Replace("'", "''") + "'" }

# Resolve one executable and verify it before writing anything. Prefer the
# adjacent bundle so a portable install retains its own data-directory identity.
if (-not $CliPath) {
  $adjacent = Join-Path $bundleRoot 'kern-cli.exe'
  $onPath = Get-Command kern-cli.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  $registered = Get-ItemProperty 'HKCU:\Software\Kern\Installer' -ErrorAction SilentlyContinue
  if (Test-Path -LiteralPath $adjacent -PathType Leaf) { $CliPath = $adjacent }
  elseif ($onPath) { $CliPath = $onPath.Source }
  elseif ($registered -and $registered.PSObject.Properties['InstallDir']) { $CliPath = Join-Path $registered.InstallDir 'kern-cli.exe' }
  else { throw 'Cannot find Kern. Install/extract Kern first and pass -CliPath C:\Apps\Kern\kern-cli.exe.' }
}
$exe = (Resolve-Path -LiteralPath $CliPath).Path
if (-not (Test-Path -LiteralPath $exe -PathType Leaf) -or [IO.Path]::GetFileName($exe) -ine 'kern-cli.exe') { throw 'CliPath must name kern-cli.exe, not the desktop executable.' }
$probe = & $exe --version
if ($LASTEXITCODE -ne 0) { throw 'kern-cli.exe --version failed.' }
$info = ($probe -join "`n") | ConvertFrom-Json
if (-not $info.ok -or $info.data.name -ne 'kern-cli' -or -not $info.data.version) { throw 'Unexpected Kern version response.' }
$server = [ordered]@{command=$exe; args=@('mcp')}
if ($PrintMcpConfig) {
  if ($Agent -eq 'codex') {
    Write-Output "[mcp_servers.kern]"
    Write-Output ('command = ' + (ConvertTo-Json -InputObject $exe -Compress))
    Write-Output 'args = ["mcp"]'
  } else { [ordered]@{mcpServers=[ordered]@{kern=$server}} | ConvertTo-Json -Depth 6 }
  return
}
if (-not $SkillsDir) {
  $profileRoot = [Environment]::GetFolderPath('UserProfile')
  switch ($Agent) {
    'codex' { $SkillsDir = Join-Path $profileRoot '.agents\skills' }
    'claude' { $SkillsDir = Join-Path $profileRoot '.claude\skills' }
    'pi' { $SkillsDir = Join-Path $profileRoot '.pi\agent\skills' }
    'custom' { throw 'Use -SkillsDir to select the parent skills directory for a custom agent.' }
  }
}
# Resolve relative paths against PowerShell's current location, which can differ
# from the process directory after Set-Location in an interactive session.
$SkillsDir = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($SkillsDir)
$target = Join-Path $SkillsDir 'kern'

# Download every source before creating/changing the user's skill directory.
# SourceRoot is an explicit offline override; a shipped bundle is autodetected.
if ($SourceRoot) { $SourceRoot = (Resolve-Path -LiteralPath $SourceRoot).Path }
elseif (Test-Path -LiteralPath (Join-Path $bundleRoot 'skills/kern/SKILL.md') -PathType Leaf) { $SourceRoot = $bundleRoot }
$texts = [ordered]@{}
foreach ($name in @('SKILL.md','SKILL.zn.md')) {
  if ($SourceRoot) { $text = [IO.File]::ReadAllText((Join-Path $SourceRoot "skills/kern/$name"), $utf8) }
  else {
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    $url = "https://raw.githubusercontent.com/lyone0x/kern/$Ref/skills/kern/$name"
    $response = Invoke-WebRequest -UseBasicParsing -Uri $url -TimeoutSec 30
    # Decode bytes explicitly: Windows PowerShell may misinterpret UTF-8 text/plain.
    $stream = $response.RawContentStream; $stream.Position = 0
    $reader = New-Object IO.StreamReader($stream, $utf8)
    try { $text = $reader.ReadToEnd() } finally { $reader.Dispose() }
  }
  if ($text.Length -lt 100 -or $text -match '^\s*<(!DOCTYPE|html)') { throw "Invalid skill payload: $name" }
  $texts[$name] = $text
}
if ($texts['SKILL.md'] -notmatch '(?m)^name: kern\s*$' -or $texts['SKILL.md'] -notmatch '(?m)^description: .+') { throw 'Invalid Kern skill frontmatter.' }
$source = if ($SourceRoot) { 'local-bundle' } else { "github:$Ref" }
$texts['references/kern-location.json'] = ([ordered]@{executable=$exe;version=$info.data.version;source=$source;mcp=$server} | ConvertTo-Json -Depth 6) + "`n"

$exists = Test-Path -LiteralPath $target
if ($exists) {
  if (-not (Test-Path -LiteralPath $target -PathType Container)) { throw 'The target skill path is not a directory.' }
  foreach ($entry in @((Get-Item -LiteralPath $target -Force)) + @(Get-ChildItem -LiteralPath $target -Recurse -Force)) {
    if ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Refusing to update a skill containing a junction or symbolic link.' }
  }
  $identical = $true
  foreach ($name in $texts.Keys) {
    $file = Join-Path $target $name
    if (-not (Test-Path -LiteralPath $file -PathType Leaf) -or [IO.File]::ReadAllText($file,$utf8) -cne $texts[$name]) { $identical = $false; break }
  }
  if ($identical) { Write-Host "Kern skill is already current: $target" }
  elseif (-not $Force) { throw 'A different Kern skill already exists. Review it, then use -Force to update with a ZIP backup.' }
} else { $identical = $false }
if (-not $identical) {
  $null = New-Item -ItemType Directory -Path $SkillsDir -Force
  $suffix = [guid]::NewGuid().ToString('N')
  $stage = Join-Path $SkillsDir ".kern-install-$suffix"
  $previous = Join-Path $SkillsDir ".kern-previous-$suffix"
  $moved = $false
  try {
    $null = New-Item -ItemType Directory -Path $stage
    if ($exists) {
      # Keep user additions. ZIP backups are not discovered as duplicate skills.
      Get-ChildItem -LiteralPath $target -Force | Copy-Item -Destination $stage -Recurse -Force
      Add-Type -AssemblyName System.IO.Compression.FileSystem
      $backup = Join-Path $SkillsDir "kern-backup-$suffix.zip"
      [IO.Compression.ZipFile]::CreateFromDirectory($target,$backup)
      Write-Host "Previous skill backed up: $backup"
    }
    foreach ($name in $texts.Keys) {
      $file = Join-Path $stage $name
      $null = New-Item -ItemType Directory -Path (Split-Path -Parent $file) -Force
      [IO.File]::WriteAllText($file,$texts[$name],$utf8)
    }
    if ($exists) { [IO.Directory]::Move($target,$previous); $moved = $true }
    try { [IO.Directory]::Move($stage,$target) }
    catch { if ($moved) { [IO.Directory]::Move($previous,$target); $moved = $false }; throw }
    if ($moved) { Remove-Item -LiteralPath $previous -Recurse -Force }
    Write-Host "Installed Kern skill: $target"
  } finally { if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force } }
}
Write-Host "Kern $($info.data.version): $exe"
Write-Host 'Reload/restart the agent, then ask it to use Kern and inspect workspace_info.'
Write-Host 'Optional MCP registration (run in PowerShell; agent configuration has not been changed):'
switch ($Agent) {
  'codex' { Write-Host ('codex mcp add kern -- ' + (Quote-PS $exe) + ' mcp') }
  'claude' { Write-Host ('claude mcp add --transport stdio --scope user kern -- ' + (Quote-PS $exe) + ' mcp') }
  'pi' { Write-Host ('pi mcp add kern -- ' + (Quote-PS $exe) + ' mcp') }
  'custom' { [ordered]@{mcpServers=[ordered]@{kern=$server}} | ConvertTo-Json -Depth 6 | Write-Host }
}
Write-Host 'Add note folders in Kern to authorize them; installation does not grant access.'
