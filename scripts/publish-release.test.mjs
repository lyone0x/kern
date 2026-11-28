import assert from 'node:assert/strict'
import {test} from 'node:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {createHash} from 'node:crypto'
import {publish, verifiedAssets} from './publish-release.mjs'

const sha = data => createHash('sha256').update(data).digest('hex')
function fixture(t, tag = 'v0.2.0') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kern-publish-'))
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}))
  const assets = path.join(dir, 'assets'); fs.mkdirSync(assets)
  const changelog = path.join(dir, 'CHANGELOG.md')
  fs.writeFileSync(changelog, '# Changelog\n\n## [Unreleased]\n\n### Updated\n\n- Keep the latest release.\n')
  const base = `Kern-${tag.slice(1)}-windows-amd64`
  const files = [...(!tag.includes('-') ? [`${base}-setup.exe`] : []), `${base}-portable.zip`]
  for (const file of files) fs.writeFileSync(path.join(assets, file), 'payload ' + file)
  fs.writeFileSync(path.join(assets, `${base}.sha256`), files.map(file => `${sha(fs.readFileSync(path.join(assets, file)))}  ${file}\n`).join(''))
  return {dir: assets, changelog, tag, repo: 'owner/repo', token: 'test', files}
}

// Stateful GitHub transport. Assertions exercise the actual publish orchestration,
// including paginated APIs, upload verification, public state and release deletion.
function github(options, initial = []) {
  let nextID = 1000
  const releases = structuredClone(initial), calls = [], bodies = [], notePaths = [], deleted = []
  let failUpload = false, failEdit = false, failDeleteID, corruptUpload = false, hidePublished = false, failListPage
  let omitDigest = false, extras = false, onPublic, onUpload
  const response = (data, status = 200) => ({ok: status >= 200 && status < 300, status, json: async () => structuredClone(data), arrayBuffer: async () => data})
  const target = () => releases.find(r => r.tag_name === options.tag)
  const localAssets = () => options.files.map((name, i) => {
    const bytes = fs.readFileSync(path.join(options.dir, name))
    return {id: 5000 + i, name, state: 'uploaded', size: bytes.length, digest: omitDigest ? null : `sha256:${sha(bytes)}`}
  })
  const api = async (url, init = {}) => {
    const u = new URL(url), route = u.pathname.replace('/repos/owner/repo', ''), method = init.method || 'GET'
    calls.push([method, route, u.search])
    assert(!route.startsWith('/git/'), 'Never delete Git tags')
    if (route === '/releases' && method === 'GET') {
      const page = Number(u.searchParams.get('page') || 1)
      if (page === failListPage) return response({}, 503)
      return response(releases.slice((page - 1) * 100, page * 100))
    }
    if (route.startsWith('/releases/tags/')) {
      const found = releases.find(r => r.tag_name === decodeURIComponent(route.slice('/releases/tags/'.length)))
      // The tag endpoint only exposes published releases. Drafts must be
      // discovered through the authenticated list and fetched by release ID.
      return found && !found.draft ? response(hidePublished ? {...found, draft: true} : found) : response({}, 404)
    }
    const asset = /^\/releases\/assets\/(\d+)$/.exec(route)
    if (asset) {
      assert.equal(init.headers.Accept, 'application/octet-stream')
      const found = target()?.assets.find(a => a.id === Number(asset[1]))
      return found ? response(fs.readFileSync(path.join(options.dir, found.name))) : response({}, 404)
    }
    const list = /^\/releases\/(\d+)\/assets$/.exec(route)
    if (list) {
      const found = releases.find(r => r.id === Number(list[1])), page = Number(u.searchParams.get('page') || 1)
      return found ? response((found.assets || []).slice((page - 1) * 100, page * 100)) : response({}, 404)
    }
    const match = /^\/releases\/(\d+)$/.exec(route)
    if (match) {
      const index = releases.findIndex(r => r.id === Number(match[1]))
      if (index < 0) return response({}, 404)
      if (method === 'GET') return response(hidePublished && !releases[index].draft ? {...releases[index], draft: true} : releases[index])
      assert.equal(method, 'DELETE')
      assert.equal(target()?.draft, false, 'Old releases must survive until the replacement is public')
      assert.notEqual(releases[index].tag_name, options.tag)
      if (releases[index].id === failDeleteID) return response({}, 503)
      deleted.push(releases[index].tag_name); releases.splice(index, 1)
      return response(null, 204)
    }
    throw Error(`Unexpected API: ${method} ${url}`)
  }
  const gh = args => {
    calls.push(['gh', ...args])
    const at = args.indexOf('--notes-file')
    if (at >= 0) { notePaths.push(args[at + 1]); bodies.push(fs.readFileSync(args[at + 1], 'utf8')) }
    switch (args[1]) {
      case 'create':
        assert(args.includes('--draft')); assert(args.includes('--verify-tag'))
        releases.push({id: ++nextID, tag_name: options.tag, draft: true, assets: []}); break
      case 'upload':
        if (failUpload) throw Error('upload failed')
        assert.deepEqual(args.slice(3, args.indexOf('--repo')).map(p => path.basename(p)), options.files)
        assert(!args.some(a => /\.sha256$|(?:^|[\/])(?:kern|kern-cli)\.exe$|^LICENSE$/.test(a)))
        target().assets = localAssets()
        if (corruptUpload) target().assets[0].digest = 'sha256:' + '0'.repeat(64)
        if (extras) target().assets.push({id: 9000, name: 'kern.exe', size: 10, state: 'uploaded'})
        onUpload?.(releases)
        break
      case 'edit':
        if (failEdit) throw Error('publish failed')
        assert(args.includes('--draft=false')); target().draft = false; onPublic?.(releases); break
      default: throw Error('Unexpected gh action: ' + args[1])
    }
  }
  return {api, gh, releases, calls, deleted, bodies, notePaths, target, localAssets,
    set changes(value) {
      if ('failUpload' in value) failUpload = value.failUpload
      if ('failEdit' in value) failEdit = value.failEdit
      if ('failDeleteID' in value) failDeleteID = value.failDeleteID
      if ('corruptUpload' in value) corruptUpload = value.corruptUpload
      if ('hidePublished' in value) hidePublished = value.hidePublished
      if ('failListPage' in value) failListPage = value.failListPage
      if ('omitDigest' in value) omitDigest = value.omitDigest
      if ('extras' in value) extras = value.extras
      if ('onPublic' in value) onPublic = value.onPublic
      if ('onUpload' in value) onUpload = value.onUpload
    },
  }
}
const old = (id, tag, draft = false) => ({id, tag_name: tag, draft, assets: []})

test('stable releases upload only setup EXE and ZIP, verify them, then delete older releases', async t => {
  const f = fixture(t), remote = github(f, [old(1, 'v0.1.0')])
  await publish({...f, ...remote})
  assert.deepEqual(remote.releases.map(r => r.tag_name), [f.tag])
  assert.deepEqual(remote.deleted, ['v0.1.0'])
  assert.deepEqual(remote.calls.filter(c => c[0] === 'gh').map(c => c[2]), ['create', 'upload', 'edit'])
  assert(remote.calls.findIndex(c => c[0] === 'DELETE') > remote.calls.findIndex(c => c[0] === 'gh' && c[2] === 'edit'))
  assert(remote.bodies.every(body => body === '### Updated\n\n- Keep the latest release.\n'))
  assert(remote.notePaths.every(file => !fs.existsSync(file)))
  assert.equal(verifiedAssets(f.dir, f.tag).files.length, 2)
  assert(!remote.calls.some(c => c[1].startsWith('/releases/tags/')), 'Draft verification must not use the published-tag endpoint')
})

test('ambiguous drafts and failed release-ID lookup stop before mutation', async t => {
  const f = fixture(t), duplicate = github(f, [old(1, f.tag, true), old(2, f.tag, true)])
  await assert.rejects(() => publish({...f, ...duplicate}), /Multiple releases/)
  assert(!duplicate.calls.some(c => c[0] === 'gh' || c[0] === 'DELETE'))
  const remote = github(f, [old(3, f.tag, true)])
  const api = async (url, init) => new URL(url).pathname.endsWith('/releases/3')
    ? {ok: false, status: 403}
    : remote.api(url, init)
  await assert.rejects(() => publish({...f, ...remote, api}), /403/)
  assert(!remote.calls.some(c => c[0] === 'gh' || c[0] === 'DELETE'))
})

test('pagination includes every older published version and preserves drafts and unrelated tags', async t => {
  const f = fixture(t, 'v0.200.0')
  const releases = Array.from({length: 105}, (_, i) => old(i + 1, `v0.${i}.0`))
  const remote = github(f, [...releases, old(201, 'v0.201.0', true), old(202, 'manual-docs')])
  await publish({...f, ...remote})
  assert.equal(remote.deleted.length, 105)
  assert.deepEqual(remote.releases.map(r => r.tag_name).sort(), ['manual-docs', 'v0.201.0', f.tag].sort())
  assert(remote.calls.some(c => c[1] === '/releases' && c[2].includes('page=2')))
})

test('older and equal-core RC jobs cannot replace a newer published version', async t => {
  for (const [tag, newer] of [['v0.9.0', 'v0.10.0'], ['v0.2.0-rc.2', 'v0.2.0-rc.10'], ['v0.2.0-rc.10', 'v0.2.0']]) {
    const f = fixture(t, tag), remote = github(f, [old(1, newer)])
    await assert.rejects(() => publish({...f, ...remote}), /newer/i)
    assert(!remote.calls.some(c => c[0] === 'gh' || c[0] === 'DELETE'))
  }
})

test('RC uploads only ZIP and a final version retires its release candidates', async t => {
  const f = fixture(t, 'v0.2.0-rc.10'), remote = github(f, [old(1, 'v0.2.0-rc.2')])
  await publish({...f, ...remote})
  assert.equal(remote.target().assets.length, 1)
  assert(remote.calls.find(c => c[0] === 'gh' && c[2] === 'create').includes('--prerelease'))
  assert(remote.calls.find(c => c[0] === 'gh' && c[2] === 'edit').includes('--latest=false'))
  const stable = fixture(t), next = github(stable, [old(2, f.tag)])
  await publish({...stable, ...next}); assert.deepEqual(next.deleted, [f.tag])
})

test('upload, hash, extra-asset, publication and confirmation failures preserve old releases', async t => {
  for (const failure of [{failUpload: true}, {corruptUpload: true}, {extras: true}, {failEdit: true}, {hidePublished: true}]) {
    const f = fixture(t), remote = github(f, [old(1, 'v0.1.0')]); remote.changes = failure
    await assert.rejects(() => publish({...f, ...remote}))
    assert.deepEqual(remote.deleted, [], JSON.stringify(failure))
    assert(remote.releases.some(r => r.tag_name === 'v0.1.0'))
  }
})

test('a failed draft upload can resume without deleting or overwriting a published release', async t => {
  const f = fixture(t), remote = github(f, [old(1, 'v0.1.0')]); remote.changes = {failUpload: true}
  await assert.rejects(() => publish({...f, ...remote}), /upload failed/)
  assert.equal(remote.target().draft, true)
  remote.changes = {failUpload: false}; remote.calls.length = 0
  await publish({...f, ...remote})
  assert.deepEqual(remote.calls.filter(c => c[0] === 'gh').map(c => c[2]), ['upload', 'edit'])
  assert.deepEqual(remote.deleted, ['v0.1.0'])
})

test('a complete uploaded draft resumes by ID without replacing its attachments', async t => {
  const f = fixture(t), remote = github(f, [old(1, 'v0.1.0'), old(2, f.tag, true)])
  remote.target().assets = remote.localAssets()
  await publish({...f, ...remote})
  assert.equal(remote.target().id, 2)
  assert.deepEqual(remote.calls.filter(c => c[0] === 'gh').map(c => c[2]), ['edit'])
  assert.deepEqual(remote.deleted, ['v0.1.0'])
})

test('draft asset lookup errors never authorize replacement or publication', async t => {
  const f = fixture(t), remote = github(f, [old(1, 'v0.1.0'), old(2, f.tag, true)])
  const api = async (url, init) => new URL(url).pathname.endsWith('/releases/2/assets')
    ? {ok: false, status: 503}
    : remote.api(url, init)
  await assert.rejects(() => publish({...f, ...remote, api}), /503/)
  assert(!remote.calls.some(c => c[0] === 'gh' || c[0] === 'DELETE'))
})

test('cleanup failure can retry after publication without re-uploading assets', async t => {
  const f = fixture(t), remote = github(f, [old(1, 'v0.0.1'), old(2, 'v0.1.0')]); remote.changes = {failDeleteID: 2}
  await assert.rejects(() => publish({...f, ...remote}), /503/)
  assert.equal(remote.target().draft, false)
  assert.deepEqual(remote.deleted, ['v0.0.1'])
  remote.changes = {failDeleteID: undefined}; remote.calls.length = 0
  await publish({...f, ...remote})
  assert.deepEqual(remote.releases.map(r => r.tag_name), [f.tag])
  assert(!remote.calls.some(c => c[0] === 'gh'))
})

test('published mismatching packages are never replaced and never authorize old release deletion', async t => {
  const f = fixture(t), remote = github(f, [old(1, 'v0.1.0'), old(2, f.tag)])
  remote.target().assets = remote.localAssets(); remote.target().assets[0].digest = 'sha256:wrong'
  await assert.rejects(() => publish({...f, ...remote}), /hash|checksum/i)
  assert(!remote.calls.some(c => c[0] === 'gh' || c[0] === 'DELETE'))
})

test('assets without a GitHub digest are downloaded and hashed before old releases are removed', async t => {
  const f = fixture(t), remote = github(f, [old(1, 'v0.1.0')]); remote.changes = {omitDigest: true}
  await publish({...f, ...remote})
  assert(remote.calls.some(c => c[1].startsWith('/releases/assets/')))
  assert.deepEqual(remote.deleted, ['v0.1.0'])
})

test('a newer release appearing during upload or publication stops cleanup', async t => {
  for (const when of ['onUpload', 'onPublic']) {
    const f = fixture(t), remote = github(f, [old(1, 'v0.1.0')])
    remote.changes = {[when]: releases => releases.push(old(88, 'v0.3.0'))}
    await assert.rejects(() => publish({...f, ...remote}), /newer/i)
    assert.deepEqual(remote.deleted, [])
  }
})

test('failed pagination is not mistaken for an empty release history', async t => {
  const f = fixture(t, 'v0.200.0'), remote = github(f, Array.from({length: 100}, (_, i) => old(i + 1, `v0.${i}.0`)))
  remote.changes = {failListPage: 2}
  await assert.rejects(() => publish({...f, ...remote}), /503/)
  assert(!remote.calls.some(c => c[0] === 'gh' || c[0] === 'DELETE'))
})

test('bad local files or empty notes fail before any remote call', async t => {
  const f = fixture(t), remote = github(f)
  fs.appendFileSync(path.join(f.dir, f.files[0]), 'corrupt')
  await assert.rejects(() => publish({...f, ...remote}), /checksum/)
  assert.equal(remote.calls.length, 0)
  const another = fixture(t), clean = github(another)
  fs.writeFileSync(path.join(another.dir, 'config.json'), 'private')
  await assert.rejects(() => publish({...another, ...clean}), /Unexpected release files/)
  fs.unlinkSync(path.join(another.dir, 'config.json'))
  fs.writeFileSync(another.changelog, '## [Unreleased]\n\n### Fixed\n')
  await assert.rejects(() => publish({...another, ...clean}), /Empty Changelog/)
  assert.equal(clean.calls.length, 0)
})
