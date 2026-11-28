# Extract a pinned portable compiler; never install build tools into the user's system.
param([Parameter(Mandatory)][string]$Destination)
$ErrorActionPreference='Stop'
$archive=Join-Path ([IO.Path]::GetTempPath()) ('kern-nsis-'+[guid]::NewGuid()+'.zip')
try {
  # SourceForge routes some PowerShell user agents to its HTML download page.
  # Use Windows curl's direct binary redirect handling and still verify bytes.
  & curl.exe --fail --location --retry 2 --connect-timeout 15 --max-time 180 --silent --show-error 'https://downloads.sourceforge.net/project/nsis/NSIS%203/3.13/nsis-3.13.zip' --output $archive
  if($LASTEXITCODE -ne 0){throw 'NSIS download failed'}
  $sha=[Security.Cryptography.SHA256]::Create();$stream=[IO.File]::OpenRead($archive)
  try {$hash=([BitConverter]::ToString($sha.ComputeHash($stream))).Replace('-','').ToLowerInvariant()}finally{$stream.Dispose();$sha.Dispose()}
  if($hash -ne 'ba63dffc4410ee89193e1cb5a41989991bd77c61068da17e3156d136b7b0b3d8'){throw 'NSIS archive checksum mismatch'}
  Expand-Archive -LiteralPath $archive -DestinationPath $Destination -Force
  $compiler=Join-Path $Destination 'nsis-3.13/Bin/makensis.exe'
  if(!(Test-Path -LiteralPath $compiler)){throw 'Incomplete NSIS compiler'}
  Write-Output (Resolve-Path -LiteralPath $compiler).Path
}finally{Remove-Item -LiteralPath $archive -Force -ErrorAction SilentlyContinue}
