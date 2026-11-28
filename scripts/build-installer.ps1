# Package an existing, versioned payload. Tests override only local identities.
param(
  [Parameter(Mandatory)][string]$Payload,[Parameter(Mandatory)][string]$Output,
  [Parameter(Mandatory)][string]$Version,[string]$Nsis = $env:KERN_NSIS,
  [string]$TestScope,[string]$TestShellRoot,[string]$LegacyUpgrade
)
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
$Payload=(Resolve-Path -LiteralPath $Payload).Path
$Output=[IO.Path]::GetFullPath($Output)
if(!$Nsis){$Nsis=(Get-Command makensis.exe -ErrorAction Stop).Source}
$Nsis=(Resolve-Path -LiteralPath $Nsis).Path
$tmp=Join-Path ([IO.Path]::GetTempPath()) ('kern-setup-assets-'+[guid]::NewGuid())
try {
  $null=New-Item -ItemType Directory -Path $tmp
  & node (Join-Path $root 'scripts/windows-icon.mjs') (Join-Path $tmp 'kern.ico')
  if($LASTEXITCODE -ne 0){throw 'Cannot render installer icons'}
  & node (Join-Path $root 'scripts/windows-installer-assets.mjs') $tmp
  if($LASTEXITCODE -ne 0){throw 'Cannot render installer artwork'}
  $delete=Join-Path $tmp 'delete.nsh'
  $lines=@('# Exact owned-file list generated from the packaged payload.')
  foreach($item in Get-ChildItem -LiteralPath $Payload -Recurse -File){
    $name=$item.FullName.Substring($Payload.Length+1)
    if($name -match '["$\r\n]'){throw 'Unsafe payload filename'}
    $lines+='Delete "$INSTDIR\'+$name+'"'
  }
  foreach($item in (Get-ChildItem -LiteralPath $Payload -Recurse -Directory|Sort-Object {$_.FullName.Length} -Descending)){
    $lines+='RMDir "$INSTDIR\'+$item.FullName.Substring($Payload.Length+1)+'"'
  }
  [IO.File]::WriteAllLines($delete,$lines,(New-Object Text.UTF8Encoding($false)))
  $arguments=@('/INPUTCHARSET','UTF8','/WX','/V2',"/DVersion=$Version","/DPayload=$Payload","/DOutput=$Output","/DSource=$root","/DAssets=$tmp","/DDeleteList=$delete")
  if($TestScope){
    if($TestScope -notmatch '^[a-f0-9]{8,32}$' -or !$TestShellRoot -or $Output.StartsWith((Join-Path $root 'release'),[StringComparison]::OrdinalIgnoreCase)){throw 'Test compiler identity must use isolated output and shell folders'}
    $arguments+=@("/DInstallKey=Software\KernInstallerTest\$TestScope","/DUninstallKey=Software\Microsoft\Windows\CurrentVersion\Uninstall\KernInstallerTest-$TestScope","/DLegacyKey=Software\KernInstallerQA\$TestScope","/DFileClass=KernInstallerTest.$TestScope","/DFileExtension=.kernqa$TestScope","/DTestShellRoot=$TestShellRoot")
    if(!$LegacyUpgrade){$LegacyUpgrade='{'+[guid]::NewGuid().ToString().ToUpperInvariant()+'}'}
    $arguments+="/DLegacyUpgrade=$LegacyUpgrade"
  }elseif($TestShellRoot -or $LegacyUpgrade){throw 'Test identity requires TestScope'}
  $arguments+=Join-Path $root 'build/windows/Kern.nsi'
  & $Nsis @arguments
  if($LASTEXITCODE -ne 0){throw 'NSIS compilation failed'}
}finally{Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue}
