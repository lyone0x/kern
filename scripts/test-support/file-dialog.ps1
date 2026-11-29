param([int]$TargetProcessId, [string]$FilePath, [switch]$Cancel, [switch]$Confirm, [switch]$IncludeChildProcesses)
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new()
Add-Type @'
using System;
using System.Text;
using System.Runtime.InteropServices;
using System.Collections.Generic;
public static class KernDialog {
 public delegate bool EnumProc(IntPtr h, IntPtr p);
 [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc p, IntPtr l);
 [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr h, EnumProc p, IntPtr l);
 [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h,StringBuilder s,int n);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h,StringBuilder s,int n);
 [DllImport("user32.dll")] public static extern int GetDlgCtrlID(IntPtr h);
 [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")] public static extern bool IsWindowEnabled(IntPtr h);
 [DllImport("user32.dll")] public static extern IntPtr GetParent(IntPtr h);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern IntPtr SendMessage(IntPtr h,uint m,IntPtr w,string l);
 [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h,uint m,IntPtr w,IntPtr l);
 public static string Class(IntPtr h){var b=new StringBuilder(256);GetClassName(h,b,256);return b.ToString();}
 public static string Text(IntPtr h){var b=new StringBuilder(1024);GetWindowText(h,b,1024);return b.ToString();}
 public static IntPtr Find(uint pid){IntPtr found=IntPtr.Zero;EnumWindows((h,p)=>{uint current;GetWindowThreadProcessId(h,out current);if(current==pid&&Class(h)=="#32770"&&IsWindowVisible(h)&&IsWindowEnabled(h))found=h;return true;},IntPtr.Zero);return found;}
 public static List<IntPtr> Children(IntPtr root){var list=new List<IntPtr>();EnumChildWindows(root,(h,p)=>{list.Add(h);return true;},IntPtr.Zero);return list;}
}
'@
$dialog = [IntPtr]::Zero
$deadline = [DateTime]::UtcNow.AddSeconds(8)
while ($dialog -eq [IntPtr]::Zero -and [DateTime]::UtcNow -lt $deadline) {
 $owned = @($TargetProcessId)
 if ($IncludeChildProcesses) {
  $processes = @(Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId)
  do {
   $next = @($processes | Where-Object { $_.ParentProcessId -in $owned -and $_.ProcessId -notin $owned } | ForEach-Object { [int]$_.ProcessId })
   $owned += $next
  } while ($next.Count -gt 0)
 }
 foreach ($ownerId in $owned) { $dialog = [KernDialog]::Find($ownerId); if ($dialog -ne [IntPtr]::Zero) { break } }
 if ($dialog -eq [IntPtr]::Zero) { Start-Sleep -Milliseconds 50 }
}
if ($dialog -eq [IntPtr]::Zero) { throw 'Owned file dialog not found' }
$controls = @([KernDialog]::Children($dialog) | ForEach-Object { @{handle=$_.ToInt64();class=[KernDialog]::Class($_);name=[KernDialog]::Text($_);id=[KernDialog]::GetDlgCtrlID($_);parentId=[KernDialog]::GetDlgCtrlID([KernDialog]::GetParent($_))} })
if ($Cancel) {
 [KernDialog]::PostMessage($dialog,0x111,[IntPtr]2,[IntPtr]::Zero) | Out-Null
 'cancelled'
} elseif ($Confirm) {
 [KernDialog]::PostMessage($dialog,0x111,[IntPtr]1,[IntPtr]::Zero) | Out-Null
 'confirmed'
} elseif ($FilePath) {
 $edit = $controls | Where-Object { $_.class -eq 'Edit' -and $_.parentId -eq 1148 } | Select-Object -First 1
 if (-not $edit) { $edit = $controls | Where-Object { $_.class -eq 'Edit' -and $_.id -eq 1148 } | Select-Object -First 1 }
 if (-not $edit) { $edit = $controls | Where-Object { $_.class -eq 'Edit' -and $_.id -eq 1001 } | Select-Object -First 1 }
 if (-not $edit) { $edit = $controls | Where-Object { $_.class -eq 'Edit' -and $_.id -eq 1152 } | Select-Object -First 1 }
 if (-not $edit) { throw 'File name edit not found' }
 [KernDialog]::SendMessage([IntPtr]$edit.handle,0x000C,[IntPtr]::Zero,$FilePath) | Out-Null
 [KernDialog]::PostMessage($dialog,0x111,[IntPtr]1,[IntPtr]::Zero) | Out-Null
 'submitted'
} else { $controls | Where-Object { $_.class -in @('Edit','Button','ComboBox') } | ConvertTo-Json -Compress }
