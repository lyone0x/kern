// Resolve a release request before checking out the build source. Manual runs
// use the workflow on main, but both build and publish use the same tag commit.
import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {spawnSync} from 'node:child_process'
import {releaseVersion} from './release-version.mjs'

export function resolveReleaseTarget({eventName,ref,inputTag}) {
  let tag
  if(eventName==='workflow_dispatch')tag=inputTag
  else if(eventName==='push' && ref?.startsWith('refs/tags/'))tag=ref.slice('refs/tags/'.length)
  else throw Error('Release requires a tag push or workflow_dispatch with an existing tag')
  if(typeof tag!=='string' || !tag.startsWith('v') || tag!==tag.trim())throw Error('Specify an existing tag such as v0.1.0')
  const {version}=releaseVersion(tag)
  if(tag!==`v${version}`)throw Error('Release tag must be canonical')
  return {tag,version,ref:`refs/tags/${tag}`}
}
export function resolveTagCommit(tag,cwd=process.cwd()) {
  const {ref}=resolveReleaseTarget({eventName:'workflow_dispatch',inputTag:tag})
  // checkout's fetch-depth: 0 supplies the tags, including annotated tags.
  // Never resolve an unqualified name that could fall back to a branch.
  const result=spawnSync('git',['rev-parse','--verify','--quiet',`${ref}^{commit}`],{cwd,encoding:'utf8'})
  if(result.error)throw result.error
  const sha=result.stdout.trim()
  if(result.status!==0 || !/^[0-9a-f]{40}$/.test(sha))throw Error(`Release tag does not resolve to a commit: ${tag}`)
  return sha
}
if(process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  try {
    const target=resolveReleaseTarget({eventName:process.env.GITHUB_EVENT_NAME,ref:process.env.GITHUB_REF,inputTag:process.env.INPUT_TAG})
    const sha=resolveTagCommit(target.tag)
    if(!process.env.GITHUB_OUTPUT)throw Error('GITHUB_OUTPUT is required')
    fs.appendFileSync(process.env.GITHUB_OUTPUT,`tag=${target.tag}\nsha=${sha}\n`)
    console.log(`Release ${target.tag} uses commit ${sha}`)
  } catch(error) {console.error(error.message);process.exitCode=1}
}
