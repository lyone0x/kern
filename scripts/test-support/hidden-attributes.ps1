param([Parameter(Mandatory=$true)][string]$Path, [ValidateSet('hide','show')][string]$Action = 'hide')
$ErrorActionPreference = 'Stop'
$attributes = [IO.File]::GetAttributes($Path)
if ($Action -eq 'hide') { $attributes = $attributes -bor [IO.FileAttributes]::Hidden }
else { $attributes = $attributes -band (-bnot [IO.FileAttributes]::Hidden) }
[IO.File]::SetAttributes($Path, $attributes)
