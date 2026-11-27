// Runs only in the publish job. Build/test never receive a write token.
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {fileURLToPath} from 'node:url'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {releaseVersion} from './release-version.mjs'
import {extractReleaseNotes} from './changelog.mjs'

export function verifiedAssets(dir,tag) {
  if(!tag?.startsWith('v'))throw Error('Release tags must start with v')
  const {version,prerelease}=releaseVersion(tag), base=`Kern-${version}-windows-amd64`
  const names=[...(!prerelease?[`${base}.msi`]:[]),`${base}-portable.zip`,'kern.exe','kern-cli.exe','LICENSE']
  const sha=file=>createHash('sha256').update(fs.readFileSync(path.join(dir,file))).digest('hex')
  const manifest=`${base}.sha256`
  const expected=names.map(name=>`${sha(name)}  ${name}`).join('\n')+'\n'
  if(fs.readFileSync(path.join(dir,manifest),'utf8')!==expected)throw Error('Release payload does not match checksum manifest')
  const all=[...names,manifest]
  if(JSON.stringify(fs.readdirSync(dir).sort())!==JSON.stringify([...all].sort()))throw Error('Unexpected release files')
  return {files:all.map(name=>path.join(dir,name)),prerelease}
}
export async function publish({dir,tag,repo,token,changelog,api=fetch,gh=(args)=>execFileSync('gh',args,{stdio:'inherit'})}) {
  if(!/^[\w.-]+\/[\w.-]+$/.test(repo ?? '') || !token)throw Error('Missing GitHub repository/token')
  const {files,prerelease}=verifiedAssets(dir,tag)
  const body=extractReleaseNotes(fs.readFileSync(changelog,'utf8'),tag)
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'kern-release-notes-'))
  const notes=path.join(temp,'notes.md')
  try {
  fs.writeFileSync(notes,body)
  const response=await api(`https://api.github.com/repos/${repo}/releases/tags/${encodeURIComponent(tag)}`,{
    headers:{Authorization:`Bearer ${token}`,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28'},
  })
  if(response.ok) {
    if(!(await response.json()).draft)throw Error('This tag is already published; use a new tag rather than replace released binaries')
  } else if(response.status===404) {
    gh(['release','create',tag,'--repo',repo,'--verify-tag','--draft','--title',`Kern ${tag}`,'--notes-file',notes,...(prerelease?['--prerelease']:[])])
  } else throw Error(`Cannot inspect existing release (HTTP ${response.status})`)
  // Retry may replace assets only while the release is still a draft.
  gh(['release','upload',tag,...files,'--repo',repo,'--clobber'])
  gh(['release','edit',tag,'--repo',repo,'--notes-file',notes,'--draft=false',`--prerelease=${prerelease}`,`--latest=${!prerelease}`])
  } finally {fs.rmSync(temp,{recursive:true,force:true})}
}
if(process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  await publish({dir:'release',tag:process.env.RELEASE_TAG,repo:process.env.GH_REPO,token:process.env.GH_TOKEN,changelog:'CHANGELOG.md'})
}
