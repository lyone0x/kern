# Build two versions of the current updater, then exercise real isolated NSIS
# installation and WebView2 restart. Neither fixture represents released 0.2.0,
# which has no updater. Only single-instance/registration/shell destinations are isolated.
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
 $source=Join-Path $root 'cmd/kern/main.go';$patched=Join-Path $work 'main.go'
 $body=[IO.File]::ReadAllText($source)
 if(!$body.Contains('kern.desktop.')){throw 'Review desktop test isolation'}
 [IO.File]::WriteAllText($patched,$body.Replace('kern.desktop.',"kern.desktop.update.$scope."),(New-Object Text.UTF8Encoding($false)))
 $overlay=Join-Path $work 'overlay.json';$replace=@{};$replace[$source]=$patched
 [IO.File]::WriteAllText($overlay,(@{Replace=$replace}|ConvertTo-Json),(New-Object Text.UTF8Encoding($false)))
 $fixtures=@{work=$work;report=$report;scope=$scope;app=(Join-Path $work 'Installed Kern');shell=(Join-Path $work 'shell');versions=@('0.4.0','0.5.0');packages=@()}
 foreach($version in $fixtures.versions){
  $env:KERN_VERSION=$version
  Run npm.cmd @('--prefix','frontend','run','build:desktop')
  $payload=Join-Path $work $version;$null=New-Item -ItemType Directory -Force $payload
  Run go @('build','-overlay',$overlay,'-ldflags',"-H=windowsgui -X github.com/lyone0x/kern/internal/buildinfo.Version=$version",'-o',"$payload/kern.exe",'./cmd/kern')
  foreach($file in @('LICENSE','skills/kern/SKILL.md','skills/kern/SKILL.zn.md','guide/AGENT_SETUP.md','guide/AGENT_SETUP.en.md','guide/RELEASE_NOTES.md','guide/RELEASE_NOTES.en.md')){
   $dest=Join-Path $payload $file;$null=New-Item -ItemType Directory -Force (Split-Path -Parent $dest);Copy-Item -LiteralPath (Join-Path $root $file) -Destination $dest -Force
  }
  if($version -eq $fixtures.versions[0]) {
    # Model old owned payload names, without reviving the retired CLI runtime.
    [IO.File]::WriteAllText((Join-Path $payload 'kern-cli.exe'),'legacy CLI fixture')
    $null=New-Item -ItemType Directory -Force (Join-Path $payload 'integrations')
    [IO.File]::WriteAllText((Join-Path $payload 'integrations/install-agent.ps1'),'# legacy installer fixture')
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
