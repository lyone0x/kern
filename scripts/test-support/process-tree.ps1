# Read only the owned desktop tree. No global display or process settings are changed.
param([Parameter(Mandatory)][int]$OwnerId,[switch]$DpiOnly)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
public static class KernScreenProbe {
  [DllImport("user32")] public static extern uint GetDpiForWindow(IntPtr hwnd);
}
'@
$p = Get-Process -Id $OwnerId
if ($p.ProcessName -ne 'kern' -or -not $p.MainWindowHandle) { throw 'Owned Kern window not found' }
if ($DpiOnly) { [KernScreenProbe]::GetDpiForWindow($p.MainWindowHandle); return }
$all = @(Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,Name,WorkingSetSize)
$ids = @($OwnerId)
for ($n=0; $n -lt $ids.Count; $n++) {
  foreach ($child in $all) { if ($child.ParentProcessId -eq $ids[$n] -and $ids -notcontains $child.ProcessId) { $ids += $child.ProcessId } }
}
$private = @(Get-CimInstance Win32_PerfRawData_PerfProc_Process | Where-Object { $ids -contains $_.IDProcess })
$tree = @($all | Where-Object { $ids -contains $_.ProcessId })
if (-not ($tree | Where-Object { $_.Name -eq 'msedgewebview2.exe' })) { throw 'Missing WebView2 descendants' }
@{dpi=[KernScreenProbe]::GetDpiForWindow($p.MainWindowHandle); processes=$tree.Count; workingSetBytes=[int64](($tree|Measure-Object WorkingSetSize -Sum).Sum); privateWorkingSetBytes=[int64](($private|Measure-Object WorkingSetPrivate -Sum).Sum); privateSamples=$private.Count; descendants=@($tree|Where-Object {$_.ProcessId -ne $OwnerId}|ForEach-Object {$_.ProcessId})} | ConvertTo-Json -Compress
