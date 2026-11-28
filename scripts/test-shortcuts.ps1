# Real NSIS shortcuts, read under en-US and UTF-8 process code pages. No global
# locale setting, shell link, installed app or personal shortcut is changed.
param([string]$Nsis=$env:KERN_NSIS,[string]$Executable)
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=New-Object Text.UTF8Encoding($false)
if(!$Executable){$Executable=Join-Path (Split-Path -Parent $PSScriptRoot) 'dist/kern.exe'}
$Executable=(Resolve-Path -LiteralPath $Executable).Path
if(!$Nsis){$Nsis=(Get-Command makensis.exe -ErrorAction Stop).Source}
$Nsis=(Resolve-Path -LiteralPath $Nsis).Path
$tmp=Join-Path ([IO.Path]::GetTempPath()) ('kern-shortcut-'+[guid]::NewGuid().ToString('N').Substring(0,8))
$app=Join-Path $tmp ('Installed Kern '+[char]0x7b14+[char]0x8bb0)
$null=New-Item -ItemType Directory $app
$target=Join-Path $app 'kern.exe';Copy-Item -LiteralPath $Executable -Destination $target
$source=@'
Unicode true
RequestExecutionLevel user
SilentInstall silent
Name "Kern"
OutFile "${Output}"
Section
  SetOutPath "${App}"
  CreateShortCut "${Links}\valid.lnk" "${App}\kern.exe" "" "${App}\kern.exe" 0
  CreateShortCut "${Links}\wrong-target.lnk" "${App}\missing.exe" "" "${App}\kern.exe" 0
  CreateShortCut "${Links}\wrong-icon.lnk" "${App}\kern.exe" "" "${App}\missing.exe" 0
  CreateShortCut "${Links}\wrong-index.lnk" "${App}\kern.exe" "" "${App}\kern.exe" 1
  CreateShortCut "${Links}\wrong-arguments.lnk" "${App}\kern.exe" "--unexpected" "${App}\kern.exe" 0
  SetOutPath "${Links}"
  CreateShortCut "${Links}\wrong-working-directory.lnk" "${App}\kern.exe" "" "${App}\kern.exe" 0
SectionEnd
'@
$ok=$false
try {
  $definition=Join-Path $tmp 'shortcuts.nsi';$maker=Join-Path $tmp 'Kern-links.exe'
  [IO.File]::WriteAllText($definition,$source,(New-Object Text.UTF8Encoding($false)))
  & $Nsis /INPUTCHARSET UTF8 /WX /V2 "/DOutput=$maker" "/DApp=$app" "/DLinks=$tmp" $definition
  if($LASTEXITCODE -ne 0){throw 'Cannot compile shortcut fixture'}
  $process=Start-Process $maker -PassThru
  try {if(!$process.WaitForExit(10000) -or $process.ExitCode){throw 'Cannot create real NSIS shortcuts'}}finally{if(!$process.HasExited){$process.Kill()};$process.Dispose()}
  $compiler=Join-Path $env:SystemRoot 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
  foreach($locale in @('en-US','UTF-8')) {
    $manifest=@"
<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0"><assemblyIdentity version="1.0.0.0" name="Kern.ShortcutTest"/><trustInfo xmlns="urn:schemas-microsoft-com:asm.v3"><security><requestedPrivileges><requestedExecutionLevel level="asInvoker" uiAccess="false"/></requestedPrivileges></security></trustInfo><application xmlns="urn:schemas-microsoft-com:asm.v3"><windowsSettings><activeCodePage xmlns="http://schemas.microsoft.com/SMI/2019/WindowsSettings">$locale</activeCodePage></windowsSettings></application></assembly>
"@
    $manifestFile=Join-Path $tmp "$locale.manifest";$probe=Join-Path $tmp "$locale.exe"
    [IO.File]::WriteAllText($manifestFile,$manifest,(New-Object Text.UTF8Encoding($false)))
    & $compiler /nologo /target:exe "/out:$probe" "/win32manifest:$manifestFile" /r:Microsoft.CSharp.dll (Join-Path $PSScriptRoot 'test-support/windows-shortcut.cs') (Join-Path $PSScriptRoot 'test-support/shortcut-probe.cs')
    if($LASTEXITCODE -ne 0){throw 'Cannot compile code-page probe'}
    $codePage=if($locale -eq 'en-US'){'1252'}else{'65001'}
    foreach($kind in @('valid','wrong-target','wrong-icon','wrong-index','wrong-arguments','wrong-working-directory')) {
      & $probe $codePage (Join-Path $tmp "$kind.lnk") $target $kind
      if($LASTEXITCODE -ne 0){throw "Shortcut check failed: $locale/$kind"}
    }
  }
  $ok=$true
  Write-Output 'PASS shortcut contract: NSIS Unicode path, English/UTF-8 processes, real target/icon/index/arguments/working directory and invalid shortcut rejection'
}finally{
  if($ok){Remove-Item -LiteralPath $tmp -Recurse -Force}else{Write-Output "Retained shortcut fixture: $tmp"}
}
