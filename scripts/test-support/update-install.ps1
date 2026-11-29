# Inspect or hold a file belonging to this explicitly isolated update fixture.
param([ValidateSet('processes','lock','setup','uninstall')][string]$Action,[string]$Path,[string]$Signal,[string]$Target)
$ErrorActionPreference='Stop'
if($Action -eq 'setup' -or $Action -eq 'uninstall'){
 $arguments=if($Action -eq 'setup'){"/S /LANGUAGE=2052 /D="+$Target}else{"/S _?="+$Target}
 $process=Start-Process -FilePath $Path -ArgumentList $arguments -PassThru
 if(!$process.WaitForExit(60000)){throw 'Isolated setup timed out'}
 exit $process.ExitCode
}elseif($Action -eq 'processes'){
 @(Get-CimInstance Win32_Process -Filter "Name='kern.exe' OR Name='kern-cli.exe' OR Name='helper.exe'" | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($Path.TrimEnd('\')+'\',[StringComparison]::OrdinalIgnoreCase) } | Select-Object ProcessId,ExecutablePath) | ConvertTo-Json -Compress
}elseif($Action -eq 'lock'){
 $stream=[IO.File]::Open($Path,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)
 try{[IO.File]::WriteAllText($Signal,'locked');while(!(Test-Path -LiteralPath ($Signal+'.release'))){Start-Sleep -Milliseconds 50}}finally{$stream.Dispose()}
}
