import assert from 'node:assert/strict'
import {test} from 'node:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {releaseVersion,writeResources} from './release-version.mjs'

test('tags produce consistent full and Windows versions',()=>{
  assert.deepEqual(releaseVersion('v12.34.567'),{version:'12.34.567',windowsVersion:'12.34.567.0',prerelease:false})
  assert.deepEqual(releaseVersion('v0.1.0-rc.1'),{version:'0.1.0-rc.1',windowsVersion:'0.1.0.0',prerelease:true})
  assert.equal(releaseVersion('255.255.65535').windowsVersion,'255.255.65535.0')
})
test('rejects malformed, unsafe, noncanonical and unpackageable versions',()=>{
  for(const value of ['v01.2.3','1.2','release-1.2.3','1.2.3.4','1.2.3+meta','1.2.3-01','1.2.3-','256.0.0','0.256.0','0.0.65536','1.2.3\n','1.2.3; echo bad','$(cmd)'])assert.throws(()=>releaseVersion(value),value)
})
test('build resources agree with the tag without altering templates',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'kern-version-'))
  try {
    const v=releaseVersion('v2.3.4-rc.1');writeResources(dir,v)
    const r=JSON.parse(fs.readFileSync(path.join(dir,'info.json')))
    assert.equal(r.fixed.file_version,'2.3.4.0');assert.equal(r.info['0409'].ProductVersion,v.version)
    assert.match(fs.readFileSync(path.join(dir,'kern.manifest'),'utf8'),/name="Kern.Editor" version="2.3.4.0"/)
  } finally {fs.rmSync(dir,{recursive:true,force:true})}
})
