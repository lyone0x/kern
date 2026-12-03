import {spawnSync} from 'node:child_process'
export function binaryVersion(executable) {
  const result=spawnSync('powershell.exe',['-NoProfile','-Command','(Get-Item -LiteralPath $env:KERN_VERSION_EXE).VersionInfo.ProductVersion'],{env:{...process.env,KERN_VERSION_EXE:executable},encoding:'utf8',windowsHide:true})
  if(result.status!==0||!result.stdout.trim())throw Error(result.stderr||'Missing Windows version resource')
  return result.stdout.trim()
}
