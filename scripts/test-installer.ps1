# Real EXE install/upgrade/uninstall. Identity and shell destinations are isolated
# at compile time; visible name remains Kern. No personal installation is changed.
param(
  [Parameter(Mandatory)][string]$Setup,[string]$Nsis=$env:KERN_NSIS,[string]$OldMsi,[switch]$Interactive,
  # Manual release recovery can use newer tests against an unchanged tag.
  # Only this source root supplies compiler scripts, artwork and package inputs.
  [string]$SourceRoot
)
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=New-Object Text.UTF8Encoding($false)
if(!$SourceRoot){$SourceRoot=Split-Path -Parent $PSScriptRoot}
$root=(Resolve-Path -LiteralPath $SourceRoot).Path
. (Join-Path $PSScriptRoot 'test-support/installer-window.ps1')
. (Join-Path $PSScriptRoot 'test-support/msi-isolation.ps1')
Add-Type -Path (Join-Path $PSScriptRoot 'test-support/windows-shortcut.cs')
$Setup=(Resolve-Path -LiteralPath $Setup).Path
$scope=[guid]::NewGuid().ToString('N').Substring(0,8)
$tmp=Join-Path ([IO.Path]::GetTempPath()) ('kern-install-'+$scope)
$null=New-Item -ItemType Directory $tmp
$app=Join-Path $tmp ('Installed Kern '+[char]0x7B14+[char]0x8BB0)
$payload=Join-Path $tmp 'payload';$shell=Join-Path $tmp 'shell'
$exe=Join-Path $tmp 'Kern-test-setup.exe'
$reg='HKCU:\Software\KernInstallerTest\'+$scope
$arp='HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\KernInstallerTest-'+$scope
$upgrade='{'+[guid]::NewGuid().ToString().ToUpperInvariant()+'}'
$version=(Get-Item -LiteralPath $Setup).VersionInfo.ProductVersion
$zip=Join-Path (Split-Path -Parent $Setup) "Kern-$version-windows-amd64-portable.zip"
$report=Join-Path $root ('frontend/test-results/installer-'+$scope)
$null=New-Item -ItemType Directory -Force $report
$installer=New-Object -ComObject WindowsInstaller.Installer
$realBefore=@($installer.RelatedProducts('{7CA3566E-D5FB-4892-A55D-B251CAFF3A15}')) -join ','
$mdKey='HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\.md\UserChoice'
$mdBefore=Get-ItemProperty $mdKey -ErrorAction SilentlyContinue|Select-Object ProgId,Hash|ConvertTo-Json -Compress
$realBeforeDir=Get-ItemProperty 'HKCU:\Software\Kern\Installer' -ErrorAction SilentlyContinue|Select-Object InstallDir,StartMenu|ConvertTo-Json -Compress
$process=$null;$ok=$false
function Wait-For([scriptblock]$Check,[string]$Message,[int]$Seconds=20){
  $watch=[Diagnostics.Stopwatch]::StartNew()
  do{if(& $Check){return};Start-Sleep -Milliseconds 120}while($watch.Elapsed.TotalSeconds -lt $Seconds)
  throw $Message
}
function Run-Setup([string]$Language='1033',[switch]$Silent){
  $args="/LANGUAGE=$Language "+$(if($Silent){'/S '}else{''})+"/D=$app"
  Start-Process $exe -ArgumentList $args -PassThru
}
function Wait-Exit([Diagnostics.Process]$P,[int]$Code=0){
  if(!$P.WaitForExit(45000)){throw 'Installer did not exit'}
  if($P.ExitCode -ne $Code){throw "Installer exit $($P.ExitCode), expected $Code"}
}
function FileHash([string]$Path){
  $sha=[Security.Cryptography.SHA256]::Create();$stream=[IO.File]::OpenRead($Path)
  try{return [BitConverter]::ToString($sha.ComputeHash($stream))}finally{$stream.Dispose();$sha.Dispose()}
}
function Assert-Installed {
  $info=Get-ItemProperty $arp
  if($info.DisplayName -ne 'Kern' -or $info.DisplayVersion -ne $version -or $info.DisplayIcon -ne ('"'+$app+'\kern.exe",0') -or $info.UninstallString -ne ('"'+$app+'\uninstall.exe"') -or !$info.NoModify -or !$info.NoRepair){throw 'Wrong Windows/Geek uninstall registration'}
  foreach($item in Get-ChildItem -LiteralPath $payload -Recurse -File){
    $relative=$item.FullName.Substring($payload.Length+1)
    $actual=Join-Path $app $relative
    if(!(Test-Path -LiteralPath $actual) -or [Convert]::ToBase64String([IO.File]::ReadAllBytes($actual)) -ne [Convert]::ToBase64String([IO.File]::ReadAllBytes($item.FullName))){throw "Installed bytes differ: $relative"}
  }
  if(!(Test-Path -LiteralPath (Join-Path $app 'uninstall.exe'))){throw 'No independent uninstaller'}
  foreach($p in @((Join-Path $shell 'Desktop/Kern.lnk'),(Join-Path $shell 'Programs/Kern/Kern.lnk'))){
    if(!(Test-Path -LiteralPath $p)){throw "Missing shortcut: $p"}
    $location=if($p -eq (Join-Path $shell 'Desktop/Kern.lnk')){'desktop'}else{'start-menu'}
    Copy-Item -LiteralPath $p -Destination (Join-Path $report ("shortcut-$location.lnk")) -Force
    $link=[KernShortcut]::Verify($p,(Join-Path $app 'kern.exe'))
    Write-Output ("PASS Unicode shortcut: $p; $link")
  }
  & node (Join-Path $root 'scripts/test-support/check-setup-icons.mjs') $exe (Join-Path $app 'uninstall.exe')
  if($LASTEXITCODE -ne 0){throw 'Installer/uninstaller branding failed'}
}
function Seed-Data {
  $null=New-Item -ItemType Directory -Force (Join-Path $app 'data')
  [IO.File]::WriteAllText((Join-Path $app 'data/config.json'),'{"roots":[],"autoSave":false}')
  [IO.File]::WriteAllText((Join-Path $app 'data/keep.txt'),'keep settings')
  [IO.File]::WriteAllText((Join-Path $app 'my-note.md'),'keep notes')
}
function Close-App {
  foreach($p in @(Get-Process kern -ErrorAction SilentlyContinue|Where-Object {$_.Path -eq (Join-Path $app 'kern.exe')})){
    Wait-For {$p.Refresh();$p.MainWindowTitle -eq 'Kern'} 'Owned app did not become ready'
    if(!$p.CloseMainWindow() -or !$p.WaitForExit(15000)){throw 'Owned app did not close normally'}
  }
}
function Assert-Launch {
  Wait-For {@(Get-Process kern -ErrorAction SilentlyContinue|Where-Object {$_.Path -eq (Join-Path $app 'kern.exe') -and $_.MainWindowTitle -eq 'Kern'}).Count -eq 1} 'Completion/shortcut did not launch Kern'
  Wait-For {Test-Path -LiteralPath (Join-Path $app 'data/session.json')} 'Installed app did not initialize'
  Close-App
}
function Check-Page([Diagnostics.Process]$P,[string]$Pattern,[string]$Label){
  $rows=Wait-InstallerText $P $Pattern
  if(($rows.Text -join ' ') -match '(?i)\bQA\b|KernInstallerTest'){throw 'Test identity leaked into installation UI'}
  Save-InstallerImage $P (Join-Path $report ($Label+'.png'))
}
function Install-Wizard([string]$Language,[string]$Label) {
  $p=Run-Setup $Language;$script:process=$p
  $zh=$Language -eq '2052'
  Check-Page $p $(if($zh){'\u6b22\u8fce'}else{'Welcome'}) ($Label+'-welcome')
  Click-Installer $p $(if($zh){'\u4e0b\u4e00\u6b65'}else{'Next'})
  $null=Wait-InstallerText $p $(if($zh){'\u6211\u63a5\u53d7'}else{'I &Agree'})
  Click-Installer $p $(if($zh){'\u6211\u63a5\u53d7'}else{'Agree'})
  $null=Wait-InstallerText $p $(if($zh){'\u9009\u62e9\u7ec4\u4ef6'}else{'Choose Components'})
  Click-Installer $p $(if($zh){'\u4e0b\u4e00\u6b65'}else{'Next'})
  Check-Page $p $(if($zh){'\u5b89\u88c5\u4f4d\u7f6e'}else{'Install Location'}) ($Label+'-directory')
  Click-Installer $p $(if($zh){'^\u5b89\u88c5\('}else{'^&Install$'})
  Check-Page $p $(if($zh){'\u6210\u529f\u5b89\u88c5|\u5b89\u88c5\u7a0b\u5e8f\u7ed3\u675f'}else{'Completing'}) ($Label+'-complete')
  Click-Installer $p $(if($zh){'\u5b8c\u6210'}else{'Finish'})
  Wait-Exit $p
  Assert-Launch
}
function Uninstall([switch]$Visible) {
  if(!(Test-Path -LiteralPath (Join-Path $app 'uninstall.exe'))){return}
  # _?= keeps the test process at the installed path so its exit code and HWND
  # are observable; normal double-clicks use NSIS's temporary self-removing copy.
  $args=$(if($Visible){''}else{'/S '})+"_?=$app"
  $p=Start-Process (Join-Path $app 'uninstall.exe') -ArgumentList $args -PassThru;$script:process=$p
  if($Visible){
    Check-Page $p 'Uninstall|\u5378\u8f7d' 'uninstall-welcome'
    Click-Installer $p 'Next|\u4e0b\u4e00\u6b65'
    $null=Wait-InstallerText $p '^&Uninstall|^\u5378\u8f7d'
    Click-Installer $p '^&Uninstall|^\u5378\u8f7d'
    Check-Page $p 'Completing|\u6210\u529f\u5378\u8f7d|\u5378\u8f7d\u7a0b\u5e8f\u7ed3\u675f' 'uninstall-complete'
    Click-Installer $p 'Finish|\u5b8c\u6210'
  }
  Wait-Exit $p
  Wait-For {!(Test-Path -LiteralPath (Join-Path $app 'kern.exe'))} 'Uninstaller kept Kern executable'
  if((Test-Path $arp) -or (Test-Path (Join-Path $shell 'Desktop/Kern.lnk')) -or (Test-Path (Join-Path $shell 'Programs/Kern/Kern.lnk'))){throw 'Uninstall left registration or shortcuts'}
  if([IO.File]::ReadAllText((Join-Path $app 'my-note.md')) -ne 'keep notes' -or [IO.File]::ReadAllText((Join-Path $app 'data/keep.txt')) -ne 'keep settings'){throw 'Uninstaller changed notes or settings'}
}
try {
  Expand-Archive -LiteralPath $zip -DestinationPath $payload
  Remove-Item -LiteralPath (Join-Path $payload 'portable.flag')
  & (Join-Path $root 'scripts/build-installer.ps1') -Payload $payload -Output $exe -Version $version -Nsis $Nsis -TestScope $scope -TestShellRoot $shell -LegacyUpgrade $upgrade
  if($Interactive){
    $process=Start-Process $exe -ArgumentList "/D=$app" -PassThru
    $null=Wait-InstallerText $process 'select a language'
    $combo=@(Get-InstallerControls $process|Where-Object {$_.Class -eq 'ComboBox'})
    if($combo.Count -ne 1){throw 'Missing language selector'}
    $languages=[KernInstallerWindow]::ComboItems([IntPtr]$combo[0].Handle)
    if($languages.Count -ne 2 -or !($languages -contains 'English')){throw 'Installer must offer exactly English and Simplified Chinese'}
    $chinese=if($languages[0] -eq 'English'){1}else{0}
    [KernInstallerWindow]::SelectCombo([IntPtr]$combo[0].Handle,$chinese)
    Save-InstallerImage $process (Join-Path $report 'language-selection.png')
    Click-Installer $process -Id 1
    $null=Wait-InstallerText $process '\u6b22\u8fce'
    $second=Run-Setup '1033' -Silent;Wait-Exit $second 1618
    Click-Installer $process -Id 2;Confirm-InstallerCancellation $process;Wait-Exit $process 1
    if((Test-Path $reg) -or (Test-Path $app)){throw 'Cancelled installer changed state'}
    Write-Output 'PASS visible cancel: Kern title, Chinese language, no files or registry'
  }
  Seed-Data
  if($Interactive){Install-Wizard '2052' 'zh'}else{$process=Run-Setup '2052' -Silent;Wait-Exit $process}
  Assert-Installed
  $info=& (Join-Path $app 'kern-cli.exe') --version|ConvertFrom-Json
  if($LASTEXITCODE -ne 0 -or $info.data.version -ne $version){throw 'Installed CLI version mismatch'}
  [void](Start-Process (Join-Path $shell 'Desktop/Kern.lnk') -PassThru);Assert-Launch
  [void](Start-Process (Join-Path $shell 'Programs/Kern/Kern.lnk') -PassThru);Assert-Launch
  Write-Output 'PASS install: exact payload, independent uninstall.exe, both shortcuts launch, Windows/Geek DisplayIcon and PE icons'
  # A running editor and higher installed versions must stop setup before writes.
  $beforeHash=FileHash (Join-Path $app 'kern.exe')
  $running=Start-Process (Join-Path $app 'kern.exe') -PassThru
  Wait-For {$running.Refresh();$running.MainWindowTitle -eq 'Kern'} 'Editor did not open for running-process protection'
  $process=Run-Setup '1033' -Silent;Wait-Exit $process 2
  if($running.HasExited -or (FileHash (Join-Path $app 'kern.exe')) -ne $beforeHash){throw 'Setup interrupted or overwrote running Kern'}
  Close-App
  Set-ItemProperty $reg -Name Version -Value '255.255.65535'
  try {$process=Run-Setup '1033' -Silent;Wait-Exit $process 2}finally{Set-ItemProperty $reg -Name Version -Value $version}
  if((FileHash (Join-Path $app 'kern.exe')) -ne $beforeHash){throw 'Downgrade changed program bytes'}
  Write-Output 'PASS locked editor and downgrade protection: unchanged executable, no terminated editor'
  if($Interactive){Install-Wizard '1033' 'en-upgrade'}else{$process=Run-Setup '1033' -Silent;Wait-Exit $process}
  Assert-Installed
  Uninstall -Visible:$Interactive
  Write-Output 'PASS overwrite upgrade and independent uninstall: English/Chinese, original directory, notes/settings and user .md default preserved'
  if($OldMsi){
    $previous=Copy-IsolatedMsi (Resolve-Path $OldMsi).Path (Join-Path $tmp 'old.msi') 'Kern' $upgrade $scope
    [GC]::Collect();[GC]::WaitForPendingFinalizers()
    $p=Start-Process msiexec.exe -ArgumentList "/i `"$($previous.Path)`" /qn /norestart INSTALLFOLDER=`"$app`"" -PassThru;Wait-Exit $p
    if($Interactive){Install-Wizard '2052' 'msi-migration'}else{$process=Run-Setup '2052' -Silent;Wait-Exit $process}
    Assert-Installed
    if(@($installer.RelatedProducts($upgrade)).Count){throw 'MSI migration left a duplicate old installation'}
    Uninstall -Visible:$Interactive
    Write-Output 'PASS old MSI to EXE migration: no duplicate product, original path/data kept, independent uninstaller works'
  }
  $process=Run-Setup '1033' -Silent;Wait-Exit $process
  # Exercise the normal self-removing uninstaller too, without the test-only _?=.
  $process=Start-Process (Join-Path $app 'uninstall.exe') -ArgumentList '/S' -PassThru
  Wait-Exit $process
  Wait-For {!(Test-Path (Join-Path $app 'uninstall.exe')) -and !(Test-Path $arp)} 'Normal uninstaller did not remove itself or its application entry'
  Write-Output 'PASS normal standalone uninstall.exe self-removal; no maintenance page in setup'
  $ok=$true
}finally{
  if($process -and !$process.HasExited){
    try {
      $yes=@(Get-InstallerControls $process -EnabledWindowsOnly|Where-Object {$_.Class -eq 'Button' -and $_.Id -eq 6 -and $_.Enabled})
      if(!$yes.Count){Click-Installer $process -Id 2 -TimeoutSeconds 3}
      Confirm-InstallerCancellation $process -TimeoutSeconds 3
    }catch{}
    if(!$process.WaitForExit(3000)){$process.Kill();$process.WaitForExit()}
  }
  Close-App
  if(Test-Path $arp){Uninstall}
  foreach($code in @($installer.RelatedProducts($upgrade))){$p=Start-Process msiexec.exe -ArgumentList "/x $code /qn /norestart" -PassThru;Wait-Exit $p}
  if((@($installer.RelatedProducts('{7CA3566E-D5FB-4892-A55D-B251CAFF3A15}')) -join ',') -ne $realBefore){throw 'Real MSI identity changed'}
  $after=Get-ItemProperty 'HKCU:\Software\Kern\Installer' -ErrorAction SilentlyContinue|Select-Object InstallDir,StartMenu|ConvertTo-Json -Compress
  if($after -ne $realBeforeDir){throw 'Real installation changed'}
  $mdAfter=Get-ItemProperty $mdKey -ErrorAction SilentlyContinue|Select-Object ProgId,Hash|ConvertTo-Json -Compress
  if($mdAfter -ne $mdBefore){throw 'User Markdown default changed'}
  Write-Output "Installer evidence: $report; fixtures: $tmp"
  if($ok){Write-Output 'PASS EXE installer and uninstall contract'}
}
