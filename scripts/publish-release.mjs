// Runs only in the publish job. Build/test never receive a write token.
import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {createHash} from 'node:crypto'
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

export async function publish({dir, tag, repo, token, changelog, api = fetch}) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo ?? '') || !token) throw Error('Missing GitHub repository/token')
  const {assets, prerelease} = verifiedAssets(dir, tag)
  const body = extractReleaseNotes(fs.readFileSync(changelog, 'utf8'), tag), version = versionParts(tag)
  async function request(route, {method = 'GET', missing = false, binary = false, json, upload} = {}) {
    const host = upload ? 'uploads.github.com' : 'api.github.com'
    const headers = {Authorization: `Bearer ${token}`, Accept: binary ? 'application/octet-stream' : 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28'}
    if (upload || json) headers['Content-Type'] = upload ? 'application/octet-stream' : 'application/json'
    const response = await api(`https://${host}/repos/${repo}${route}`, {method, headers, signal: AbortSignal.timeout(60000),
      body: upload ? fs.readFileSync(upload) : JSON.stringify(json)})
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
  async function tagged(releases) {
    // /releases/tags/:tag does not expose drafts, even to their owner. Resolve
    // the exact tag in the authenticated list, then keep using its stable ID.
    const matches = releases.filter(release => release.tag_name === tag)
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
  async function confirmed(id, draft) {
    if (checkTarget(await request(`/releases/${id}`), draft) !== id) throw Error('Release identity changed')
  }
  async function matches(uploaded, expected) {
    if (!uploaded || uploaded.state !== 'uploaded' || uploaded.size !== expected.size) return false
    const digest = uploaded.digest || `sha256:${hash(await request(`/releases/assets/${releaseID(uploaded.id)}`, {binary: true}))}`
    return digest === expected.digest
  }
  async function checkAssets(id, {fillDraft = false} = {}) {
    const route = `/releases/${id}/assets`, remote = await pages(route)
    const byName = new Map(remote.map(a => [a.name, a]))
    if (byName.size !== remote.length || remote.some(a => !assets.some(expected => expected.name === a.name))) throw Error('Unexpected uploaded release assets')
    for (const expected of assets) {
      const uploaded = byName.get(expected.name)
      if (await matches(uploaded, expected)) continue
      if (!fillDraft) throw Error(`Missing, incomplete or checksum mismatch: ${expected.name}`)
      // Only replace a mismatched asset on the confirmed draft, never a public release.
      await confirmed(id, true)
      if (uploaded) await request(`/releases/assets/${releaseID(uploaded.id)}`, {method: 'DELETE'})
      await request(`${route}?name=${encodeURIComponent(expected.name)}`, {method: 'POST', upload: expected.file})
    }
  }
  async function createDraft() {
    // A missing Git tag must not be implicitly created from the default branch.
    const ref = await request(`/git/ref/tags/${encodeURIComponent(tag)}`)
    if (ref?.ref !== `refs/tags/${tag}`) throw Error(`Cannot verify existing Git tag ${tag}`)
    return request('/releases', {method: 'POST', json: {tag_name: tag, name: `Kern ${tag}`, body, draft: true, prerelease}})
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
    await confirmed(currentID, false)
    if (remaining.some(r => !r.draft && versionParts(r.tag_name) && compare(versionParts(r.tag_name), version) < 0)) throw Error('Older releases remain; retry publication to finish cleanup')
    return deleted
  }

  // A late build may not replace or remove a newer published version.
  const existing = await tagged(await history())
  if (existing && !existing.draft) {
    const id = checkTarget(existing, false)
    await checkAssets(id)
    // Idempotent recovery after cleanup failed: do not overwrite published packages.
    return {tag, deleted: await cleanup(id), resumed: true}
  }
  // The create response identifies this draft, even when the list still shows
  // the previous snapshot and the draft's web URL starts with "untagged-".
  const id = checkTarget(existing ?? await createDraft(), true)
  await checkAssets(id, {fillDraft: true})
  await checkAssets(id)
  await history()
  await confirmed(id, true)
  await request(`/releases/${id}`, {method: 'PATCH', json: {body, draft: false, prerelease, make_latest: String(!prerelease)}})
  await confirmed(id, false)
  await checkAssets(id)
  return {tag, deleted: await cleanup(id), resumed: false}
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = await publish({dir: 'release', tag: process.env.RELEASE_TAG, repo: process.env.GH_REPO, token: process.env.GH_TOKEN, changelog: 'CHANGELOG.md'})
  console.log(`Published ${result.tag}; removed older releases: ${result.deleted.join(', ') || 'none'}`)
}
