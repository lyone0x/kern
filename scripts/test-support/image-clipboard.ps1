param([Parameter(Mandatory=$true)][string]$ReadyFile, [Parameter(Mandatory=$true)][string]$DoneFile)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$previous = [System.Windows.Forms.Clipboard]::GetDataObject()
$image = New-Object System.Drawing.Bitmap(160,80)
$graphics = [System.Drawing.Graphics]::FromImage($image)
$graphics.Clear([System.Drawing.Color]::LightSteelBlue)
$reset = Join-Path (Split-Path $ReadyFile) 'clipboard.reset'
try {
  [System.Windows.Forms.Clipboard]::SetImage($image)
  [IO.File]::WriteAllText($ReadyFile, 'ready')
  $deadline = [DateTime]::UtcNow.AddMinutes(3)
  while (!(Test-Path -LiteralPath $DoneFile) -and [DateTime]::UtcNow -lt $deadline) {
    if (Test-Path -LiteralPath $reset) {
      [System.Windows.Forms.Clipboard]::SetImage($image)
      Remove-Item -LiteralPath $reset
      [IO.File]::WriteAllText(($reset + '.done'), 'ready')
    }
    Start-Sleep -Milliseconds 50
  }
} finally {
  if ($previous) { [System.Windows.Forms.Clipboard]::SetDataObject($previous, $true) }
  else { [System.Windows.Forms.Clipboard]::Clear() }
  $graphics.Dispose(); $image.Dispose()
}
