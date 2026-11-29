# Inspect or restore only the Kern process created by the caller.
param([Parameter(Mandatory)][int]$OwnerId, [ValidateSet('inspect','restore')][string]$Action='inspect')
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class SpaceWindow {
 [StructLayout(LayoutKind.Sequential)] public struct Rect { public int Left, Top, Right, Bottom; }
 [DllImport("user32")] public static extern bool IsIconic(IntPtr h);
 [DllImport("user32")] public static extern bool IsZoomed(IntPtr h);
 [DllImport("user32")] public static extern bool ShowWindowAsync(IntPtr h, int command);
 [DllImport("user32")] public static extern bool GetWindowRect(IntPtr h, out Rect rect);
}
'@
$process = Get-Process -Id $OwnerId
$handle = $process.MainWindowHandle
if ($handle -eq [IntPtr]::Zero -or $process.MainWindowTitle -ne 'Kern') { throw 'Owned Kern window not ready' }
if ($Action -eq 'restore') { [void][SpaceWindow]::ShowWindowAsync($handle, 9) }
$rect = New-Object SpaceWindow+Rect
if (![SpaceWindow]::GetWindowRect($handle, [ref]$rect)) { throw 'Cannot read owned window bounds' }
@{minimized=[SpaceWindow]::IsIconic($handle);maximized=[SpaceWindow]::IsZoomed($handle);left=$rect.Left;top=$rect.Top;width=$rect.Right-$rect.Left;height=$rect.Bottom-$rect.Top} | ConvertTo-Json -Compress
