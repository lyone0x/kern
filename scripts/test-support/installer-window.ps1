# Only inspect/click the native installer HWND owned by the specified child PID.
Add-Type -AssemblyName System.Drawing
Add-Type @'
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class KernInstallerWindow {
 public delegate bool Callback(IntPtr h,IntPtr p);
 [DllImport("user32")] static extern bool EnumWindows(Callback f,IntPtr p);
 [DllImport("user32")] static extern bool EnumChildWindows(IntPtr h,Callback f,IntPtr p);
 [DllImport("user32")] static extern uint GetWindowThreadProcessId(IntPtr h,out uint p);
 [DllImport("user32",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h,StringBuilder s,int n);
 [DllImport("user32",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h,StringBuilder s,int n);
 [DllImport("user32")] static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32")] static extern bool IsWindowEnabled(IntPtr h);
 [DllImport("user32")] static extern int GetDlgCtrlID(IntPtr h);
 [DllImport("user32")] public static extern bool PostMessage(IntPtr h,uint m,IntPtr w,IntPtr l);
 [DllImport("user32",CharSet=CharSet.Unicode)] public static extern IntPtr SendMessage(IntPtr h,uint m,IntPtr w,string l);
 [DllImport("user32",CharSet=CharSet.Unicode,EntryPoint="SendMessageW")] static extern IntPtr SendNumber(IntPtr h,uint m,IntPtr w,IntPtr l);
 [DllImport("user32",CharSet=CharSet.Unicode,EntryPoint="SendMessageW")] static extern IntPtr SendText(IntPtr h,uint m,IntPtr w,StringBuilder l);
 public static string[] ComboItems(IntPtr h){int count=SendNumber(h,0x0146,IntPtr.Zero,IntPtr.Zero).ToInt32();var values=new List<string>();for(int i=0;i<count;i++){var s=new StringBuilder(512);SendText(h,0x0148,(IntPtr)i,s);values.Add(s.ToString());}return values.ToArray();}
 public static void SelectCombo(IntPtr h,int index){SendNumber(h,0x014E,(IntPtr)index,IntPtr.Zero);}
 [DllImport("user32")] public static extern bool PrintWindow(IntPtr h,IntPtr dc,uint flags);
 [DllImport("user32")] public static extern bool ShowWindowAsync(IntPtr h,int command);
 [DllImport("user32")] public static extern bool GetWindowRect(IntPtr h,out Rect r);
 [DllImport("user32")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr value);
 public struct Rect {public int Left,Top,Right,Bottom;}
 public class Control { public long Handle; public int Id; public string Text,Class; public bool Enabled; }
 static Control Read(IntPtr h){var text=new StringBuilder(4096);var type=new StringBuilder(128);GetWindowText(h,text,text.Capacity);GetClassName(h,type,type.Capacity);return new Control {Handle=h.ToInt64(),Id=GetDlgCtrlID(h),Text=text.ToString(),Class=type.ToString(),Enabled=IsWindowEnabled(h)};}
 public static Control[] Windows(uint pid){var rows=new List<Control>();EnumWindows((h,p)=>{uint owner;GetWindowThreadProcessId(h,out owner);if(owner==pid&&IsWindowVisible(h))rows.Add(Read(h));return true;},IntPtr.Zero);return rows.ToArray();}
 public static Control[] Controls(IntPtr parent){var rows=new List<Control>();EnumChildWindows(parent,(h,p)=>{if(IsWindowVisible(h))rows.Add(Read(h));return true;},IntPtr.Zero);return rows.ToArray();}
}
'@
function Get-InstallerControls([Diagnostics.Process]$Process,[switch]$EnabledWindowsOnly) {
  $Process.Refresh()
  if($Process.HasExited){return @()}
  $rows=@()
  foreach($window in [KernInstallerWindow]::Windows($Process.Id)){
    # A modal MessageBox disables its owner. Its child buttons can still report
    # enabled individually; do not act on those underlying page controls.
    if(!$EnabledWindowsOnly -or $window.Enabled){$rows+=@([KernInstallerWindow]::Controls([IntPtr]$window.Handle))}
  }
  return $rows
}
function Wait-InstallerText([Diagnostics.Process]$Process,[string]$Pattern,[int]$TimeoutSeconds=20) {
  $clock=[Diagnostics.Stopwatch]::StartNew()
  do {
    $rows=@(Get-InstallerControls $Process)
    if($rows | Where-Object {$_.Text -match $Pattern}){return $rows}
    if($Process.HasExited){throw "Installer exited before '$Pattern' (exit $($Process.ExitCode))"}
    Start-Sleep -Milliseconds 100
  } while($clock.Elapsed.TotalSeconds -lt $TimeoutSeconds)
  throw "Installer did not show '$Pattern'. Controls: $($rows.Text -join ' | ')"
}
function Click-Installer {
  [CmdletBinding(DefaultParameterSetName='Text')]
  param(
    [Parameter(Mandatory,Position=0)][Diagnostics.Process]$Process,
    [Parameter(Mandatory,Position=1,ParameterSetName='Text')][string]$Pattern,
    [Parameter(Mandatory,ParameterSetName='Id')][int]$Id,
    [int]$TimeoutSeconds=20
  )
  $clock=[Diagnostics.Stopwatch]::StartNew();$buttons=@()
  do {
    $rows=@(Get-InstallerControls $Process -EnabledWindowsOnly)
    $buttons=@($rows|Where-Object {$_.Class -eq 'Button' -and $_.Enabled -and $(if($PSCmdlet.ParameterSetName -eq 'Id'){$_.Id -eq $Id}else{$_.Text -match $Pattern})})
    if($buttons.Count -eq 1){break}
    if($buttons.Count -gt 1){throw "Ambiguous enabled installer button: ID=$Id, pattern='$Pattern'"}
    if($Process.HasExited){throw "Installer exited before button ID=$Id, pattern='$Pattern'"}
    Start-Sleep -Milliseconds 100
  }while($clock.Elapsed.TotalSeconds -lt $TimeoutSeconds)
  if($buttons.Count -ne 1){throw "Missing enabled installer button: ID=$Id, pattern='$Pattern'. Controls: $($rows|ForEach-Object {'{0}={1}' -f $_.Id,$_.Text})"}
  # IDYES/IDNO/IDOK/IDCANCEL are stable across Windows display languages.
  # Restrict every action to one enabled button in this process's active dialog.
  $handle=[IntPtr]$buttons[0].Handle;$point=[IntPtr](10 -bor (10 -shl 16))
  if(![KernInstallerWindow]::PostMessage($handle,0x0201,[IntPtr]1,$point) -or ![KernInstallerWindow]::PostMessage($handle,0x0202,[IntPtr]::Zero,$point)){throw 'Cannot click owned installer control'}
}
function Confirm-InstallerCancellation([Diagnostics.Process]$Process,[int]$TimeoutSeconds=20) {
  # MessageBox button labels follow Windows, not the NSIS language selection.
  Click-Installer $Process -Id 6 -TimeoutSeconds $TimeoutSeconds
}
function Save-InstallerImage([Diagnostics.Process]$Process,[string]$File) {
  # Native wizards replace HWNDs between pages. Wait for one stable dialog;
  # taking a screenshot against the previous page's handle races that transition.
  $clock=[Diagnostics.Stopwatch]::StartNew();$lastHandle=0;$stable=0;$window=$null
  $previous=[KernInstallerWindow]::SetThreadDpiAwarenessContext([IntPtr](-4))
  try {
    do {
      $windows=@([KernInstallerWindow]::Windows($Process.Id) | Where-Object {$_.Class -in @('MsiDialogCloseClass','#32770')})
      $candidate=$null;$rect=New-Object KernInstallerWindow+Rect
      foreach($item in $windows){
        [void][KernInstallerWindow]::ShowWindowAsync([IntPtr]$item.Handle,9)
        if([KernInstallerWindow]::GetWindowRect([IntPtr]$item.Handle,[ref]$rect) -and ($rect.Right-$rect.Left) -gt 200 -and ($rect.Bottom-$rect.Top) -gt 100){$candidate=$item}
      }
      if($candidate -and $candidate.Handle -eq $lastHandle){$stable++}else{$stable=0}
      if($candidate){$lastHandle=$candidate.Handle}else{$lastHandle=0}
      if($stable -ge 3){$window=$candidate;break}
      Start-Sleep -Milliseconds 100
    }while($clock.Elapsed.TotalSeconds -lt 8)
    if(!$window){throw 'No stable installer window for screenshot'}
    if(![KernInstallerWindow]::GetWindowRect([IntPtr]$window.Handle,[ref]$rect)){throw 'Cannot inspect installer geometry'}
    $bitmap=New-Object Drawing.Bitmap(($rect.Right-$rect.Left),($rect.Bottom-$rect.Top))
    $graphics=[Drawing.Graphics]::FromImage($bitmap)
    try {
      $dc=$graphics.GetHdc()
      try {if(![KernInstallerWindow]::PrintWindow([IntPtr]$window.Handle,$dc,2)){throw 'Cannot capture installer'}}finally{$graphics.ReleaseHdc($dc)}
      $bitmap.Save($File,[Drawing.Imaging.ImageFormat]::Png)
    } finally {$graphics.Dispose();$bitmap.Dispose()}
  } finally {[void][KernInstallerWindow]::SetThreadDpiAwarenessContext($previous)}
}
