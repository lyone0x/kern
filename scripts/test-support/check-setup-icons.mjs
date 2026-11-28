import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {execFileSync} from 'node:child_process'
import {checkResources} from './pe-icon.mjs'
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'kern-icon-test-')),ico=path.join(dir,'kern.ico')
try {
  execFileSync(process.execPath,['scripts/windows-icon.mjs',ico])
  for(const exe of process.argv.slice(2))checkResources(exe,ico,{installer:true})
  console.log('PASS setup/uninstall PE icons: all seven approved artwork frames and DPI manifest')
}finally{fs.rmSync(dir,{recursive:true,force:true})}
