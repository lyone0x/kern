# Instrument the packaged GUI from outside via native UI Automation (no CDP).
param([Parameter(Mandatory)][string]$AppDir,[Parameter(Mandatory)][string]$SecondFile,[Parameter(Mandatory)][string]$EditorName)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
$exe = Join-Path $AppDir 'kern.exe'; $gui = $null
function Wait-Text([string]$name) {
  $q = [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::NameProperty,$name)
  $editorQuery = [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::NameProperty,$EditorName)
  $scope = [System.Windows.Automation.TreeScope]::Descendants
  $deadline = [Diagnostics.Stopwatch]::StartNew()
  do {
    $gui.Refresh()
    if ($gui.HasExited) { throw 'Owned desktop exited before readiness' }
    if ($gui.MainWindowHandle -ne [IntPtr]::Zero) {
      try {
        $editor = [System.Windows.Automation.AutomationElement]::FromHandle($gui.MainWindowHandle).FindFirst($scope,$editorQuery)
        if ($editor -and $editor.Current.IsEnabled -and !$editor.Current.IsOffscreen) {
          # Scope the marker to the editor, not the outline or the tab strip.
          $text = $null
          if ($editor.TryGetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern, [ref]$text) -and $text.DocumentRange.GetText(4000).Contains($name)) { return }
          $e = $editor.FindFirst($scope,$q)
          if ($e -and !$e.Current.IsOffscreen) { return }
        }
      } catch [System.Windows.Automation.ElementNotAvailableException] {}
    }
    Start-Sleep -Milliseconds 8
  } while ($deadline.ElapsedMilliseconds -lt 20000)
  throw "Did not find restored document content: $name"
}
try {
  $clock=[Diagnostics.Stopwatch]::StartNew(); $gui=Start-Process -FilePath $exe -WorkingDirectory $AppDir -PassThru
  Wait-Text 'InitialReleaseMarker'; $cold=$clock.Elapsed.TotalMilliseconds
  Start-Sleep -Seconds 4
  $tree=(& "$PSScriptRoot/process-tree.ps1" -OwnerId $gui.Id | ConvertFrom-Json)
  $clock.Restart(); $second=Start-Process -FilePath $exe -ArgumentList ('"'+$SecondFile+'"') -WorkingDirectory $AppDir -PassThru
  Wait-Text 'SecondReleaseMarker'; $activation=$clock.Elapsed.TotalMilliseconds
  if (-not $second.WaitForExit(10000) -or $second.ExitCode -ne 0) { throw 'Second instance did not hand off' }
  if (!$gui.CloseMainWindow() -or !$gui.WaitForExit(15000) -or $gui.ExitCode -ne 0) { throw 'Desktop did not close normally' }
  $end = [Diagnostics.Stopwatch]::StartNew()
  do { $live=@(Get-Process -Id $tree.descendants -ErrorAction SilentlyContinue); if (!$live.Count) { break }; Start-Sleep -Milliseconds 100 } while ($end.ElapsedMilliseconds -lt 10000)
  if ($live.Count) { throw 'Owned WebView2 still resident after shutdown' }
  @{coldInteractiveMs=$cold;secondReadyMs=$activation;memory=$tree;residualChildren=0;dpi=$tree.dpi} | ConvertTo-Json -Compress -Depth 4
} finally { if ($gui -and !$gui.HasExited) { $null=$gui.CloseMainWindow(); if (!$gui.WaitForExit(5000)) { $gui.Kill() } } }
