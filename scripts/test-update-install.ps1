# Build two versions of the current updater, then exercise real isolated NSIS
# installation and WebView2 restart. Neither fixture represents released 0.2.0,
# which has no updater. Only IPC/registration/shell destinations are isolated.
param([string]$Nsis=$env:KERN_NSIS, [string]$SourceRoot)
$ErrorActionPreference='Stop'
$root=if($SourceRoot){(Resolve-Path -LiteralPath $SourceRoot).Path}else{Split-Path -Parent $PSScriptRoot}
$scope=[guid]::NewGuid().ToString('N').Substring(0,8)
$work=Join-Path ([IO.Path]::GetTempPath()) ('kern-update-install-'+$scope)
$report=Join-Path $root ('frontend/test-results/update-install-'+$scope)
$oldVersion=$env:KERN_VERSION;$oldCGO=$env:CGO_ENABLED;$oldTestSource=$env:KERN_TEST_SOURCE_ROOT
function Run([string]$Program,[string[]]$Arguments){& $Program @Arguments;if($LASTEXITCODE -ne 0){throw "$Program failed $LASTEXITCODE"}}
Push-Location $root
try{
 $env:CGO_ENABLED='0'
 $env:KERN_TEST_SOURCE_ROOT=$root
 $null=New-Item -ItemType Directory -Force $work,$report
 if(!$Nsis){$Nsis=(Get-Command makensis.exe -ErrorAction Stop).Source}
 $source=Join-Path $root 'internal/ipc/pipe_windows.go';$patched=Join-Path $work 'pipe_windows.go'
 $body=[IO.File]::ReadAllText($source)
 if(!$body.Contains('kern-ipc-')){throw 'Review IPC test isolation'}
 [IO.File]::WriteAllText($patched,$body.Replace('kern-ipc-',"kern-ipc-update-$scope-"),(New-Object Text.UTF8Encoding($false)))
 $overlay=Join-Path $work 'overlay.json';$replace=@{};$replace[$source]=$patched
 [IO.File]::WriteAllText($overlay,(@{Replace=$replace}|ConvertTo-Json),(New-Object Text.UTF8Encoding($false)))
 $fixtures=@{work=$work;report=$report;scope=$scope;app=(Join-Path $work 'Installed Kern');shell=(Join-Path $work 'shell');versions=@('0.3.0','0.3.1');packages=@()}
 foreach($version in $fixtures.versions){
  $env:KERN_VERSION=$version
  Run npm.cmd @('--prefix','frontend','run','build:desktop')
  $payload=Join-Path $work $version;$null=New-Item -ItemType Directory -Force $payload
  Run go @('build','-overlay',$overlay,'-ldflags',"-H=windowsgui -X github.com/lyone0x/kern/internal/buildinfo.Version=$version",'-o',"$payload/kern.exe",'./cmd/kern')
  Run go @('build','-overlay',$overlay,'-ldflags',"-X github.com/lyone0x/kern/internal/buildinfo.Version=$version",'-o',"$payload/kern-cli.exe",'./cmd/kern-cli')
  foreach($file in @('LICENSE','skills/kern/SKILL.md','skills/kern/SKILL.zn.md','integrations/install-agent.ps1','guide/AGENT_SETUP.md','guide/AGENT_SETUP.en.md','guide/RELEASE_NOTES.md','guide/RELEASE_NOTES.en.md')){
   $dest=Join-Path $payload $file;$null=New-Item -ItemType Directory -Force (Split-Path -Parent $dest);Copy-Item -LiteralPath (Join-Path $root $file) -Destination $dest -Force
  }
  $package=Join-Path $work "Kern-$version-windows-amd64-setup.exe"
  Run powershell.exe @('-NoProfile','-ExecutionPolicy','Bypass','-File','scripts/build-installer.ps1','-Payload',$payload,'-Output',$package,'-Version',$version,'-Nsis',$Nsis,'-TestScope',$scope,'-TestShellRoot',$fixtures.shell)
  $fixtures.packages+=,$package
 }
 # A validly hashed fixture whose new GUI exits before the readiness handshake.
 # This tests installation recovery, not the download-corruption rejection path.
 $crashSource=Join-Path $work 'crash.go'
 [IO.File]::WriteAllText($crashSource,"package main`nimport `"os`"`nfunc main(){ os.Exit(23) }`n",(New-Object Text.UTF8Encoding($false)))
 Run go @('build','-ldflags','-H=windowsgui','-o',(Join-Path $payload 'kern.exe'),$crashSource)
 $fixtures.crashPackage=Join-Path $work 'not-ready-setup.exe'
 Run powershell.exe @('-NoProfile','-ExecutionPolicy','Bypass','-File','scripts/build-installer.ps1','-Payload',$payload,'-Output',$fixtures.crashPackage,'-Version',$fixtures.versions[1],'-Nsis',$Nsis,'-TestScope',$scope,'-TestShellRoot',$fixtures.shell)
 $descriptor=Join-Path $report 'fixtures.json'
 [IO.File]::WriteAllText($descriptor,($fixtures|ConvertTo-Json -Depth 5),(New-Object Text.UTF8Encoding($false)))
 Run node @((Join-Path $PSScriptRoot 'test-update-install.mjs'),$descriptor)
}finally{
 $env:KERN_VERSION=$oldVersion;$env:CGO_ENABLED=$oldCGO;$env:KERN_TEST_SOURCE_ROOT=$oldTestSource
 Pop-Location
}
