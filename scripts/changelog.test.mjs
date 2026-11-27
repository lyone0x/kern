import assert from 'node:assert/strict'
import {test} from 'node:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {spawnSync} from 'node:child_process'
import {extractReleaseNotes,finalizeChangelog} from './changelog.mjs'

const history='# Changelog\n\n## [Unreleased]\n\n### Improved\n\n- Faster search.\n\n## [0.1.0] - 2026-01-01\n\n### Added\n\n- First desktop release.\n'
test('release uses the matching version and otherwise the tagged Unreleased snapshot',()=>{
  assert.equal(extractReleaseNotes(history,'v0.1.0'),'### Added\n\n- First desktop release.\n')
  assert.equal(extractReleaseNotes(history,'v0.2.0-rc.1'),'### Improved\n\n- Faster search.\n')
  assert.equal(extractReleaseNotes(history.replace('[0.1.0]','[v0.1.0]'),'v0.1.0'),'### Added\n\n- First desktop release.\n')
})
test('empty, missing and duplicate sections fail rather than publish unrelated history',()=>{
  assert.throws(()=>extractReleaseNotes('# Changelog\n## [0.1.0]\n- Old.','v0.2.0'),/No Changelog/)
  assert.throws(()=>extractReleaseNotes('## [Unreleased]\n<!-- pending -->\n### Fixed\n','v0.2.0'),/Empty/)
  assert.throws(()=>extractReleaseNotes('## [Unreleased]\n- Pending.\n## [0.2.0]\n','v0.2.0'),/Empty/)
  assert.throws(()=>extractReleaseNotes('## [Unreleased]\n- One.\n## [Unreleased]\n- Two.','v0.2.0'),/Duplicate/)
  assert.throws(()=>extractReleaseNotes('## [0.2.0]\n- One.\n## [v0.2.0]\n- Two.','v0.2.0'),/Duplicate/)
  assert.throws(()=>extractReleaseNotes(history,'../bad'),/Use vMAJOR/)
})
test('fenced examples and comment headings do not split the selected release',()=>{
  const text='\uFEFF# Changelog\r\n\r\n## [Unreleased]\r\n<!--\r\n## [fake]\r\nprivate bookkeeping\r\n-->\r\n### Updated\r\n\r\n- Command examples:\r\n\r\n```md\r\n## [not-a-release]\r\n```\r\n\r\n## [0.1.0]\r\n\r\n- Old.\r\n'
  const notes=extractReleaseNotes(text,'v0.2.0')
  assert(notes.includes('## [not-a-release]'))
  assert(!notes.includes('private bookkeeping'));assert(!notes.includes('- Old.'))
})
test('finalizing moves pending changes into a version while preserving existing history',()=>{
  const after=finalizeChangelog(history,'v0.2.0')
  assert.match(after,/## \[Unreleased\]\n\n## \[0\.2\.0\]/)
  assert.equal(extractReleaseNotes(after,'v0.2.0'),extractReleaseNotes(history,'v0.2.0'))
  assert(after.endsWith(history.slice(history.indexOf('## [0.1.0]'))))
  assert.throws(()=>finalizeChangelog(after,'v0.2.0'),/already contains/)
  assert.throws(()=>finalizeChangelog(after,'v0.3.0'),/Empty/)
})
test('command previews without mutation and finalizes only on explicit request',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'kern-changelog-'))
  const file=path.join(dir,'CHANGELOG.md'),script=path.resolve('scripts/changelog.mjs')
  const run=args=>spawnSync(process.execPath,[script,...args],{cwd:dir,encoding:'utf8'})
  try {
    fs.writeFileSync(file,history)
    let result=run(['v0.2.0']);assert.equal(result.status,0,result.stderr);assert.equal(result.stdout,extractReleaseNotes(history,'v0.2.0'));assert.equal(fs.readFileSync(file,'utf8'),history)
    result=run(['--finalize','v0.2.0']);assert.equal(result.status,0,result.stderr)
    const finalized=fs.readFileSync(file,'utf8')
    result=run(['--finalize','v0.2.0']);assert.notEqual(result.status,0);assert.equal(fs.readFileSync(file,'utf8'),finalized)
    result=run(['v0.3.0']);assert.notEqual(result.status,0);assert.equal(result.stdout,'')
  } finally {fs.rmSync(dir,{recursive:true,force:true})}
})
