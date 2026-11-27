# Opt-in real install test in a fresh directory for the current user. Never
# override .md's default, UserChoice, an existing installation or user's notes.
param([Parameter(Mandatory)][string]$Msi)
$ErrorActionPreference='Stop'
$Msi=(Resolve-Path -LiteralPath $Msi).Path
$installer=New-Object -ComObject WindowsInstaller.Installer
if (@($installer.RelatedProducts('{7CA3566E-D5FB-4892-A55D-B251CAFF3A15}')).Count) { throw 'Kern already installed; use a disposable Windows profile' }
$cu=[Microsoft.Win32.Registry]::CurrentUser
function Read-Reg([string]$path,[string]$name='') { $key=$cu.OpenSubKey($path); if ($key){try{return $key.GetValue($name)}finally{$key.Dispose()}} }
function File-Hash([string]$path) {
  $sha=[Security.Cryptography.SHA256]::Create()
  $stream=$null
  try { $stream=[IO.File]::OpenRead($path); return [BitConverter]::ToString($sha.ComputeHash($stream)) }
  finally { if($stream){$stream.Dispose()};$sha.Dispose() }
}
$prog='Software\Classes\Kern.Markdown'; $list='Software\Classes\.md\OpenWithProgids';$choice='Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\.md\UserChoice'
foreach($key in @($prog,'Software\Kern\Installer')) { if($cu.OpenSubKey($key)){throw 'Kern registration exists; test refused'} }
if ($null -ne (Read-Reg $list 'Kern.Markdown')) {throw 'Existing Open With entry; test refused'}
$original=@((Read-Reg $choice 'ProgId'),(Read-Reg $choice 'Hash'),(Read-Reg 'Software\Classes\.md')) -join '|'
$tmp=Join-Path ([IO.Path]::GetTempPath()) ('kern-setup-'+[guid]::NewGuid());$dir=Join-Path $tmp 'Installed Kern';$ok=$false;$installed=$false;$gui=$null
New-Item -ItemType Directory $tmp|Out-Null
function MSI([string]$action, [string]$features='ALL'){$log=Join-Path $tmp "$action-$features.log";$args="/$action `"$Msi`" /qn /norestart /l*v `"$log`"";if($action -eq 'i'){$args+=" INSTALLFOLDER=`"$dir`" ADDLOCAL=$features"};$p=Start-Process msiexec.exe -ArgumentList $args -Wait -PassThru;if($p.ExitCode){throw "MSI $action failed ($($p.ExitCode)): $log"}}
try {
  MSI 'i' 'Core';$installed=$true
  if (!(Test-Path -LiteralPath "$dir/kern.exe") -or !(Test-Path -LiteralPath "$dir/skills/kern/SKILL.md") -or $null -ne (Read-Reg $list 'Kern.Markdown') -or $null -ne (Read-Reg ($prog+'\shell\open\command'))) {throw 'Core-only installation registered an association or lacks the application'}
  foreach ($file in @('LICENSE','guide/AGENT_SETUP.en.md','guide/RELEASE_NOTES.en.md')) {
    $source=Join-Path (Split-Path -Parent $PSScriptRoot) $file
    if ((File-Hash (Join-Path $dir $file)) -ne (File-Hash $source)) { throw "Installed public file differs: $file" }
  }
  $skillDir=Join-Path $tmp 'Agent skills'
  & "$dir/integrations/install-agent.ps1" -Agent custom -SkillsDir $skillDir
  $registeredCli=([IO.File]::ReadAllText((Join-Path $skillDir 'kern/references/kern-location.json'))|ConvertFrom-Json).executable
  if ($registeredCli -ne (Join-Path $dir 'kern-cli.exe')) {throw 'Installed skill points to the wrong CLI'}
  MSI 'x';$installed=$false
  if ((Test-Path -LiteralPath "$dir/kern.exe") -or (Test-Path -LiteralPath "$dir/LICENSE")) {throw 'Core-only uninstall kept installed files'}
  MSI 'i';$installed=$true
  if ($null -eq (Read-Reg $list 'Kern.Markdown') -or (Read-Reg ($prog+'\shell\open\command')) -ne ('"'+$dir+'\kern.exe" "%1"')){throw 'Open With command/registration mismatch'}
  $data=Join-Path $dir 'data';New-Item -ItemType Directory $data|Out-Null
  $sentinel=Join-Path $data 'keep.txt';[IO.File]::WriteAllText($sentinel,'keep data')
  $info=& "$dir\kern-cli.exe" cli workspace info --json | ConvertFrom-Json
  if ($LASTEXITCODE -ne 0 -or $info.data.mode -ne 'offline'){throw 'A personal desktop is running; not launching a test document'}
  $note=Join-Path $tmp 'association with spaces.md';[IO.File]::WriteAllText($note,"# Shell association`n")
  # Use the real registered file class via ShellExecute, like selecting Kern in
  # Open With. Does not route through the user's default Markdown editor.
  Add-Type @'
using System; using System.ComponentModel; using System.Runtime.InteropServices;
public static class KernOpenWith {
 [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)] struct Exec {public int size,mask;public IntPtr hwnd; public string verb,file,parameters,dir;public int show;public IntPtr instance,id;public string type;public IntPtr key;public int hotkey;public IntPtr icon,process;}
 [DllImport("shell32",CharSet=CharSet.Unicode,SetLastError=true)] static extern bool ShellExecuteEx(ref Exec p);
 [DllImport("kernel32")] static extern int GetProcessId(IntPtr h);
 [DllImport("kernel32")] public static extern bool CloseHandle(IntPtr h);
 [DllImport("kernel32")] public static extern bool GetExitCodeProcess(IntPtr h,out uint code);
 public static IntPtr Handle;
 public static int Open(string path){var p=new Exec{size=Marshal.SizeOf(typeof(Exec)),mask=1|0x40|0x100|0x400,verb="open",file=path,type="Kern.Markdown",show=1};if(!ShellExecuteEx(ref p))throw new Win32Exception();Handle=p.process;return GetProcessId(Handle);}
}
'@
  $pidOpened=[KernOpenWith]::Open($note);$gui=Get-Process -Id $pidOpened
  if ($gui.Path -ne (Join-Path $dir 'kern.exe')){ $gui=$null;throw 'Unexpected handler; not touching that process' }
  $session=Join-Path $data 'session.json';$until=[Diagnostics.Stopwatch]::StartNew();$seen=$false
  do {if(Test-Path -LiteralPath $session){$seen=([IO.File]::ReadAllText($session)|ConvertFrom-Json).activePath -eq $note};if(!$seen){Start-Sleep -Milliseconds 90}}while(!$seen -and $until.ElapsedMilliseconds -lt 15000)
  if (!$seen) { throw 'Shell-opened document was not the active session path' }
  $gui.Refresh()
  if (!$gui.CloseMainWindow()) { throw "Could not send WM_CLOSE to owned HWND $($gui.MainWindowHandle)" }
  if (!$gui.WaitForExit(15000)) { throw 'Installed GUI did not exit after close' }
  [uint32]$exit=259
  if (![KernOpenWith]::GetExitCodeProcess([KernOpenWith]::Handle,[ref]$exit) -or $exit -ne 0) {throw "Installed GUI exit code: $exit"}
  MSI 'x';$installed=$false
  if ((Test-Path -LiteralPath "$dir/kern.exe") -or (Test-Path -LiteralPath "$dir/kern-cli.exe") -or (Test-Path -LiteralPath "$dir/LICENSE") -or (Test-Path -LiteralPath "$dir/skills") -or (Test-Path -LiteralPath "$dir/guide") -or (Test-Path -LiteralPath "$dir/integrations") -or $null -ne (Read-Reg $list 'Kern.Markdown') -or $null -ne (Read-Reg ($prog+'\shell\open\command'))) {throw 'Uninstall left installed files or registration'}
  if (!(Test-Path -LiteralPath (Join-Path $skillDir 'kern/SKILL.md'))) {throw 'Uninstall removed the personal Agent skill'}
  if ([IO.File]::ReadAllText($sentinel) -ne 'keep data' -or [IO.File]::ReadAllText($note) -ne "# Shell association`n") {throw 'Uninstall changed data or notes'}
  $after=@((Read-Reg $choice 'ProgId'),(Read-Reg $choice 'Hash'),(Read-Reg 'Software\Classes\.md')) -join '|';if($after -ne $original){throw 'User default changed'}
  $ok=$true;Write-Output 'PASS MSI: Core-only installation without association, scoped full install, actual Shell Open With, quoted path, uninstall preserves notes and data, .md default unchanged'
} finally {
  if($gui -and !$gui.HasExited){$null=$gui.CloseMainWindow();if(!$gui.WaitForExit(4000)){$gui.Kill();$gui.WaitForExit()}}
  if ('KernOpenWith' -as [type]) { if ([KernOpenWith]::Handle -ne [IntPtr]::Zero) { $null=[KernOpenWith]::CloseHandle([KernOpenWith]::Handle) } }
  if($installed){MSI 'x'}
  if($ok){Remove-Item -LiteralPath $tmp -Recurse -Force}else{Write-Warning "Isolated fixture retained: $tmp"}
}
