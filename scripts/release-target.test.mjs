import assert from 'node:assert/strict'
import {test} from 'node:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {spawnSync} from 'node:child_process'
import {resolveReleaseTarget,resolveTagCommit} from './release-target.mjs'

test('push and manual retry select the same canonical tag and concurrency key',()=>{
  const push=resolveReleaseTarget({eventName:'push',ref:'refs/tags/v0.1.0'})
  const retry=resolveReleaseTarget({eventName:'workflow_dispatch',ref:'refs/heads/main',inputTag:'v0.1.0'})
  assert.deepEqual(push,retry)
  assert.deepEqual(push,{tag:'v0.1.0',version:'0.1.0',ref:'refs/tags/v0.1.0'})
  assert.equal(resolveReleaseTarget({eventName:'workflow_dispatch',inputTag:'v0.2.0-rc.1'}).tag,'v0.2.0-rc.1')
})
test('rejects branch events and unsafe or incomplete manual tag input',()=>{
  for(const value of [
    {eventName:'push',ref:'refs/heads/main'},
    {eventName:'pull_request',ref:'refs/tags/v0.1.0'},
    ...['','main','0.1.0',' v1.0.0','v1.0.0\n','v1.0.0; echo unsafe','v1.0.0\nother','v1.0.0+build','v1.0.0-01'].map(inputTag=>({eventName:'workflow_dispatch',inputTag})),
  ])assert.throws(()=>resolveReleaseTarget(value))
})
test('resolves the exact tag commit even when the default branch has moved; missing tags never fall back',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'kern-release-target-'))
  const env={...process.env,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:path.join(dir,'empty-config')}
  fs.writeFileSync(env.GIT_CONFIG_GLOBAL,'')
  const git=args=>{const r=spawnSync('git',args,{cwd:dir,env,encoding:'utf8'});assert.equal(r.status,0,r.stderr);return r.stdout.trim()}
  try{
    git(['init','-b','main']);git(['config','user.name','Release target test']);git(['config','user.email','test@example.invalid']);git(['config','commit.gpgsign','false'])
    fs.writeFileSync(path.join(dir,'source.txt'),'tagged source');git(['add','.']);git(['commit','-m','release']);git(['tag','-a','v0.1.0','-m','first'])
    const first=git(['rev-parse','HEAD'])
    fs.writeFileSync(path.join(dir,'source.txt'),'newer source');git(['add','.']);git(['commit','-m','later workflow fix'])
    assert.notEqual(git(['rev-parse','HEAD']),first)
    assert.equal(resolveTagCommit('v0.1.0',dir),first)
    assert.throws(()=>resolveTagCommit('v9.9.9',dir),/tag/i)
    const output=path.join(dir,'outputs')
    const script=path.resolve('scripts/release-target.mjs')
    const result=spawnSync(process.execPath,[script],{cwd:dir,env:{...env,GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_REF:'refs/heads/main',INPUT_TAG:'v0.1.0',GITHUB_OUTPUT:output},encoding:'utf8'})
    assert.equal(result.status,0,result.stderr)
    assert.equal(fs.readFileSync(output,'utf8'),`tag=v0.1.0\nsha=${first}\n`)
  }finally{fs.rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:100})}
})
