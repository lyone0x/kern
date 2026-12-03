# Build only the original v0.1.0 MSI layout for migration regression; never ship it.
param([Parameter(Mandatory)][string]$Output,[Parameter(Mandatory)][string]$WixBin,[Parameter(Mandatory)][string]$LegacyPayload)
$ErrorActionPreference='Stop'
$root=Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$Output=[IO.Path]::GetFullPath($Output)
$LegacyPayload=(Resolve-Path -LiteralPath $LegacyPayload).Path
if(!(Test-Path (Join-Path $LegacyPayload 'kern-cli.exe')) -or !(Test-Path (Join-Path $LegacyPayload 'integrations/install-agent.ps1'))){throw 'Supply an archived pre-HTTP payload for the historical MSI fixture'}
$parent=Split-Path -Parent $Output
$null=New-Item -ItemType Directory -Force $parent
$tmp=Join-Path $parent ('legacy-'+[guid]::NewGuid()+'.wixobj')
try {
  & (Join-Path $WixBin 'candle.exe') -nologo -arch x64 '-dVersion=0.1.0' "-dDist=$LegacyPayload" "-dPublicSource=$LegacyPayload" -out $tmp (Join-Path $PSScriptRoot 'legacy-msi.wxs')
  if($LASTEXITCODE -ne 0){throw 'Legacy fixture compilation failed'}
  & (Join-Path $WixBin 'light.exe') -nologo -spdb -out $Output $tmp
  if($LASTEXITCODE -ne 0){throw 'Legacy fixture linking failed'}
}finally{Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue}
