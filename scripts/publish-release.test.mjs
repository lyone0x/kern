import assert from 'node:assert/strict'
import {test} from 'node:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {createHash} from 'node:crypto'
import {publish} from './publish-release.mjs'

test('publication verifies assets and exposes release only after successful upload',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'kern-publish-'))
  const changelog=path.join(dir,'CHANGELOG.md');fs.writeFileSync(changelog,'# Changelog\n\n## [Unreleased]\n\n### Fixed\n\n- Retain drafts.\n\n## [1.0.0]\n\n- Older release.\n')
  const assets=path.join(dir,'assets');fs.mkdirSync(assets)
  const tag='v2.3.4-rc.1',base='Kern-2.3.4-rc.1-windows-amd64'
  const files=[`${base}-portable.zip`,'kern.exe','kern-cli.exe','LICENSE'];let sum=''
  for(const name of files){fs.writeFileSync(path.join(assets,name),name);sum+=`${createHash('sha256').update(name).digest('hex')}  ${name}\n`}
  fs.writeFileSync(path.join(assets,`${base}.sha256`),sum)
  const calls=[],notePaths=[],noteBodies=[]
  const gh=args=>{
    calls.push(args)
    const i=args.indexOf('--notes-file')
    if(i>=0){notePaths.push(args[i+1]);noteBodies.push(fs.readFileSync(args[i+1],'utf8'))}
  }
  const options={dir:assets,tag,repo:'owner/repo',token:'test',changelog,gh,api:async()=>({ok:false,status:404})}
  try {
    await publish(options)
    assert.deepEqual(calls.map(c=>c[1]),['create','upload','edit'])
    assert(calls[0].includes('--draft'));assert(calls[0].includes('--verify-tag'));assert(calls[0].includes('--prerelease'))
    assert(calls[2].includes('--latest=false'));assert(calls[2].includes('--draft=false'))
    assert.deepEqual(noteBodies,['### Fixed\n\n- Retain drafts.\n','### Fixed\n\n- Retain drafts.\n'])
    assert(notePaths.every(file=>!fs.existsSync(file)),'Temporary notes must be cleaned')
    calls.length=0
    await publish({...options,api:async()=>({ok:true,json:async()=>({draft:true})})})
    assert.deepEqual(calls.map(c=>c[1]),['upload','edit'])
    assert(calls[1].includes('--notes-file'),'A draft retry must refresh the release body')
    calls.length=0
    await assert.rejects(()=>publish({...options,gh:args=>{calls.push(args);if(args[1]==='upload')throw Error('upload failed')}}))
    assert(!calls.some(c=>c[1]==='edit'))
    calls.length=0
    await assert.rejects(()=>publish({...options,api:async()=>({ok:true,json:async()=>({draft:false})})}),/already published/)
    assert.equal(calls.length,0)
    await assert.rejects(()=>publish({...options,api:async()=>({ok:false,status:403})}),/HTTP 403/)
    assert.equal(calls.length,0)
    fs.writeFileSync(changelog,'## [Unreleased]\n\n### Fixed\n')
    await assert.rejects(()=>publish(options),/Empty Changelog/);assert.equal(calls.length,0)
    fs.writeFileSync(changelog,'## [Unreleased]\n\n- Retain drafts.\n')
    // Unexpected baggage is never attached to a release, even with valid hashes.
    fs.writeFileSync(path.join(assets,'config.json'),'private settings')
    await assert.rejects(()=>publish(options),/Unexpected release files/);assert.equal(calls.length,0)
    fs.unlinkSync(path.join(assets,'config.json'))
    fs.appendFileSync(path.join(assets,'kern.exe'),'corrupted')
    await assert.rejects(()=>publish(options),/checksum/);assert.equal(calls.length,0)
  } finally {fs.rmSync(dir,{recursive:true,force:true})}
})
