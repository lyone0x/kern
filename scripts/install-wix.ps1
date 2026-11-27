# Download a fixed NuGet payload and verify it before using the packaging tools.
param([Parameter(Mandatory)][string]$Destination)
$ErrorActionPreference = 'Stop'
$archive = Join-Path ([IO.Path]::GetTempPath()) ('kern-wix-' + [guid]::NewGuid() + '.zip')
try {
  Invoke-WebRequest 'https://api.nuget.org/v3-flatcontainer/wix/3.14.1/wix.3.14.1.nupkg' -OutFile $archive -UseBasicParsing -TimeoutSec 180
  $sha = [Security.Cryptography.SHA256]::Create()
  $stream = [IO.File]::OpenRead($archive)
  try { $hash = ([BitConverter]::ToString($sha.ComputeHash($stream))).Replace('-','').ToLowerInvariant() }
  finally { $stream.Dispose(); $sha.Dispose() }
  if ($hash -ne '15d50463c73dce31fbea5440ac33af47e92d54d4188166d207e9e39577b8fe0f') { throw 'WiX package checksum mismatch' }
  Expand-Archive -LiteralPath $archive -DestinationPath $Destination -Force
  $tools = Join-Path $Destination 'tools'
  if (!(Test-Path -LiteralPath (Join-Path $tools 'candle.exe')) -or !(Test-Path -LiteralPath (Join-Path $tools 'light.exe'))) { throw 'Incomplete WiX tools' }
  Write-Output (Resolve-Path -LiteralPath $tools).Path
} finally { Remove-Item -LiteralPath $archive -Force -ErrorAction SilentlyContinue }
