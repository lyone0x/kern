# Exercise real Windows buttons through the same helpers as the installer test.
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=New-Object Text.UTF8Encoding($false)
. (Join-Path $PSScriptRoot 'test-support/installer-window.ps1')
$fixture=Join-Path $PSScriptRoot 'test-support/installer-dialog.ps1'
# en-US is the hosted runner's language and the regression trigger. Language 0
# selects this machine's available resources (Chinese on the developer PC), so
# an English runner does not need a separately installed Chinese Windows pack.
foreach($language in @(1033,0)) {
  $p=Start-Process powershell.exe -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$fixture`" -Language $language" -PassThru
  try {
    $rows=Wait-InstallerText $p 'Kern\?' -TimeoutSeconds 8
    $active=@(Get-InstallerControls $p -EnabledWindowsOnly|Where-Object {$_.Class -eq 'Button'})
    if(@($active|Where-Object {$_.Id -eq 6}).Count -ne 1 -or @($active|Where-Object {$_.Id -eq 7}).Count -ne 1){throw 'Native fixture must expose IDYES/IDNO'}
    if(@($rows|Where-Object {$_.Class -eq 'Button' -and $_.Id -eq 6}).Count -ne 2){throw 'Fixture must also include disabled owner-page button'}
    if($language -eq 1033 -and !($active.Text -match '^&?Yes$')){throw 'Missing exact English CI button regression'}
    Write-Output ("Native language=$language, active: "+(($active|ForEach-Object {"$($_.Id)=$($_.Text)"}) -join ' / '))
    Confirm-InstallerCancellation $p -TimeoutSeconds 1
    if(!$p.WaitForExit(5000) -or $p.ExitCode -ne 6){throw 'Cancellation must choose IDYES (6)'}
  }finally{if(!$p.HasExited){$p.Kill();$p.WaitForExit()};$p.Dispose()}
}
# An unrelated process and a dialog without IDYES must never be mistaken for
# a cancellation confirmation. No click may escape the supplied child process.
$p=Start-Process powershell.exe -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$fixture`" -Language 1033 -Buttons OKCancel" -PassThru
try {
  $null=Wait-InstallerText $p 'Kern\?' -TimeoutSeconds 8
  foreach($owner in @((Get-Process -Id $PID),$p)){
    $rejected=$false
    try {Confirm-InstallerCancellation $owner -TimeoutSeconds 1}catch{if($_ -notmatch 'Missing enabled installer button'){throw};$rejected=$true}
    if(!$rejected -or $p.HasExited){throw 'Missing IDYES must fail without selecting another dialog or button'}
  }
  Click-Installer $p -Id 1 -TimeoutSeconds 1
  if(!$p.WaitForExit(5000) -or $p.ExitCode -ne 1){throw 'OK must use IDOK (1)'}
}finally{if(!$p.HasExited){$p.Kill();$p.WaitForExit()};$p.Dispose()}
Write-Output 'PASS native controls: Chinese message + English/default-system buttons, IDYES/IDOK, disabled owner and wrong-process protection'
