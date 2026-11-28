// Runs only in the publish job. Build/test never receive a write token.
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {fileURLToPath} from 'node:url'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {releaseVersion} from './release-version.mjs'
import {extractReleaseNotes} from './changelog.mjs'

const hash = bytes => createHash('sha256').update(bytes).digest('hex')
export function verifiedAssets(dir, tag) {
  if (!tag?.startsWith('v')) throw Error('Release tags must start with v')
  const {version, prerelease} = releaseVersion(tag), base = `Kern-${version}-windows-amd64`
  const names = [...(!prerelease ? [`${base}-setup.exe`] : []), `${base}-portable.zip`]
  // The checksum file travels between CI jobs, but is never a public attachment.
  const manifest = `${base}.sha256`
  if (JSON.stringify(fs.readdirSync(dir).sort()) !== JSON.stringify([...names, manifest].sort())) throw Error('Unexpected release files')
  const assets = names.map(name => {
    const file = path.join(dir, name), bytes = fs.readFileSync(file)
    if (!bytes.length) throw Error(`Empty release package: ${name}`)
    return {name, file, size: bytes.length, digest: `sha256:${hash(bytes)}`}
  })
  const expected = assets.map(a => `${a.digest.slice(7)}  ${a.name}`).join('\n') + '\n'
  if (fs.readFileSync(path.join(dir, manifest), 'utf8') !== expected) throw Error('Release payload does not match checksum manifest')
  return {files: assets.map(a => a.file), assets, prerelease}
}

// SemVer ordering, including numeric RC identifiers (rc.10 > rc.2).
function versionParts(tag) {
  if (!tag?.startsWith('v')) return null
  try {
    const {version} = releaseVersion(tag), [core, ...rest] = version.split('-')
    return {core: core.split('.').map(Number), pre: rest.length ? rest.join('-').split('.') : []}
  } catch { return null }
}
function compare(a, b) {
  for (let i = 0; i < 3; i++) if (a.core[i] !== b.core[i]) return Math.sign(a.core[i] - b.core[i])
  if (!a.pre.length || !b.pre.length) return Number(!a.pre.length) - Number(!b.pre.length)
  for (let i = 0; i < Math.max(a.pre.length, b.pre.length); i++) {
    const x = a.pre[i], y = b.pre[i]
    if (x === y) continue
    if (x === undefined) return -1
    if (y === undefined) return 1
    const nx = /^\d+$/.test(x), ny = /^\d+$/.test(y)
    if (nx && ny) return BigInt(x) < BigInt(y) ? -1 : 1
    if (nx !== ny) return nx ? -1 : 1
    return x < y ? -1 : 1
  }
  return 0
}
function releaseID(value) {
  if (!Number.isSafeInteger(value) || value <= 0) throw Error('Invalid GitHub release or asset ID')
  return value
}

export async function publish({dir, tag, repo, token, changelog, api = fetch, gh = args => execFileSync('gh', args, {stdio: 'inherit'})}) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo ?? '') || !token) throw Error('Missing GitHub repository/token')
  const {files, assets, prerelease} = verifiedAssets(dir, tag)
  const body = extractReleaseNotes(fs.readFileSync(changelog, 'utf8'), tag), version = versionParts(tag)
  const base = `https://api.github.com/repos/${repo}`
  async function request(route, {method = 'GET', missing = false, binary = false} = {}) {
    const response = await api(base + route, {method, signal: AbortSignal.timeout(60000), headers: {
      Authorization: `Bearer ${token}`, Accept: binary ? 'application/octet-stream' : 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28',
    }})
    if (missing && response.status === 404) return null
    if (!response.ok) throw Error(`GitHub ${method} ${route} failed (HTTP ${response.status})`)
    if (response.status === 204) return null
    return binary ? Buffer.from(await response.arrayBuffer()) : response.json()
  }
  async function pages(route) {
    const all = []
    for (let page = 1; page <= 10000; page++) {
      const rows = await request(`${route}?per_page=100&page=${page}`)
      if (!Array.isArray(rows)) throw Error(`Invalid GitHub list: ${route}`)
      all.push(...rows)
      if (rows.length < 100) return all
    }
    throw Error(`GitHub pagination did not finish: ${route}`)
  }
  async function history() {
    const releases = await pages('/releases')
    for (const release of releases) {
      const other = versionParts(release.tag_name)
      if (!release.draft && other && compare(other, version) > 0) throw Error(`A newer release ${release.tag_name} is already published; refusing stale publication or cleanup`)
    }
    return releases
  }
  async function tagged(releases = undefined) {
    // /releases/tags/:tag does not expose drafts, even to their owner. Resolve
    // the exact tag in the authenticated list, then keep using its stable ID.
    const matches = (releases ?? await history()).filter(release => release.tag_name === tag)
    if (matches.length > 1) throw Error(`Multiple releases found for ${tag}; refusing ambiguous publication`)
    if (!matches.length) return null
    const id = releaseID(matches[0].id)
    const release = await request(`/releases/${id}`)
    if (release?.id !== id || release.tag_name !== tag) throw Error('Release identity changed during lookup')
    return release
  }
  function checkTarget(release, draft) {
    if (!release || release.tag_name !== tag || release.draft !== draft) throw Error(`Release ${tag} is not confirmed ${draft ? 'as a draft' : 'public'}`)
    return releaseID(release.id)
  }
  async function verifyRemote(release, {allowMismatch = false} = {}) {
    const mismatch = message => { if (allowMismatch) return false; throw Error(message) }
    const remote = await pages(`/releases/${releaseID(release.id)}/assets`)
    if (JSON.stringify(remote.map(a => a.name).sort()) !== JSON.stringify(assets.map(a => a.name).sort())) return mismatch('Unexpected or missing uploaded release assets')
    for (const expected of assets) {
      const uploaded = remote.find(a => a.name === expected.name)
      if (uploaded.state !== 'uploaded' || uploaded.size !== expected.size) return mismatch(`Incomplete uploaded package: ${expected.name}`)
      const digest = uploaded.digest || `sha256:${hash(await request(`/releases/assets/${releaseID(uploaded.id)}`, {binary: true}))}`
      if (digest !== expected.digest) return mismatch(`Uploaded package checksum mismatch: ${expected.name}`)
    }
    return true
  }
  async function cleanup(currentID) {
    // Gather all pages before deleting: removing rows during pagination skips releases.
    const releases = await history()
    const older = releases.filter(r => !r.draft && r.id !== currentID && versionParts(r.tag_name) && compare(versionParts(r.tag_name), version) < 0)
      .sort((a, b) => compare(versionParts(a.tag_name), versionParts(b.tag_name)))
    const deleted = []
    for (const candidate of older) {
      const id = releaseID(candidate.id), live = await request(`/releases/${id}`, {missing: true})
      if (!live) continue // A previous cleanup or operator already removed it.
      if (live.id !== id || live.draft || live.tag_name !== candidate.tag_name) throw Error('Release changed during cleanup; refusing deletion')
      // Release deletion also removes its attachments; Git refs are never touched.
      await request(`/releases/${id}`, {method: 'DELETE', missing: true})
      deleted.push(candidate.tag_name)
    }
    const remaining = await history()
    if (!remaining.some(r => r.id === currentID && r.tag_name === tag && !r.draft)) throw Error('Current release disappeared during cleanup')
    if (remaining.some(r => !r.draft && versionParts(r.tag_name) && compare(versionParts(r.tag_name), version) < 0)) throw Error('Older releases remain; retry publication to finish cleanup')
    return deleted
  }

  // A late build may not replace or remove a newer published version.
  const existing = await tagged(await history())
  if (existing && !existing.draft) {
    const id = checkTarget(existing, false)
    await verifyRemote(existing)
    // Idempotent recovery after cleanup failed: do not overwrite published packages.
    return {tag, deleted: await cleanup(id), resumed: true}
  }
  if (existing) checkTarget(existing, true)
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'kern-release-notes-')), notes = path.join(temp, 'notes.md')
  try {
    fs.writeFileSync(notes, body)
    if (!existing) await gh(['release', 'create', tag, '--repo', repo, '--verify-tag', '--draft', '--title', `Kern ${tag}`, '--notes-file', notes, ...(prerelease ? ['--prerelease'] : [])])
    const staged = existing ?? await tagged(), id = checkTarget(staged, true)
    // Resume an already complete draft without deleting/re-uploading its assets.
    // A failed HTTP lookup is still fatal; only verified content mismatch allows upload.
    if (!existing || !await verifyRemote(staged, {allowMismatch: true})) {
      await gh(['release', 'upload', tag, ...files, '--repo', repo, '--clobber'])
    }
    const uploaded = await request(`/releases/${id}`)
    if (checkTarget(uploaded, true) !== id) throw Error('Release identity changed during upload')
    await verifyRemote(uploaded)
    await history()
    await gh(['release', 'edit', tag, '--repo', repo, '--notes-file', notes, '--draft=false', `--prerelease=${prerelease}`, `--latest=${!prerelease}`])
    const published = await request(`/releases/${id}`)
    if (checkTarget(published, false) !== id) throw Error('Release identity changed during publication')
    await verifyRemote(published)
    return {tag, deleted: await cleanup(id), resumed: false}
  } finally { fs.rmSync(temp, {recursive: true, force: true}) }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = await publish({dir: 'release', tag: process.env.RELEASE_TAG, repo: process.env.GH_REPO, token: process.env.GH_TOKEN, changelog: 'CHANGELOG.md'})
  console.log(`Published ${result.tag}; removed older releases: ${result.deleted.join(', ') || 'none'}`)
}
