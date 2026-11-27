import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {releaseVersion} from './release-version.mjs'

// Section boundaries must ignore Markdown headings inside fenced examples.
function sections(markdown) {
  const lines=markdown.replace(/^\uFEFF/,'').replace(/\r\n/g,'\n').split('\n')
  const result=[]
  let fence=null,comment=false
  for(let i=0;i<lines.length;i++) {
    const line=lines[i]
    if(fence) {
      const closing=/^ {0,3}(`+|~+)\s*$/.exec(line)
      if(closing && closing[1][0]===fence.char && closing[1].length>=fence.length)fence=null
      continue
    }
    let visible='',rest=line
    while(rest) {
      if(comment) {
        const end=rest.indexOf('-->')
        if(end<0)break
        rest=rest.slice(end+3);comment=false
      } else {
        const start=rest.indexOf('<!--')
        if(start<0){visible+=rest;break}
        visible+=rest.slice(0,start);rest=rest.slice(start+4);comment=true
      }
    }
    const opening=/^ {0,3}(`{3,}|~{3,})/.exec(visible)
    if(opening){fence={char:opening[1][0],length:opening[1].length};continue}
    const heading=/^##[ \t]+(.+?)\s*$/.exec(visible)
    if(!heading)continue
    if(result.length)result.at(-1).end=i
    const named=/^\[([^\]]+)\](?:\s+-\s+\d{4}-\d{2}-\d{2})?$/.exec(heading[1])
    result.push({name:named?.[1],start:i,end:lines.length})
  }
  return {lines,sections:result}
}
function one(items,name) {
  const found=items.filter(item=>item.name===name || (name!=='Unreleased' && item.name===`v${name}`))
  if(found.length>1)throw Error(`Duplicate Changelog section: ${name}`)
  return found[0]
}
function bodyOf(lines,section) {
  const body=lines.slice(section.start+1,section.end).join('\n').replace(/<!--[^]*?-->/g,'').trim()
  const meaningful=body.split('\n').some(line=>line.trim() && !/^\s*#{1,6}\s/.test(line) && !/^\s*[-*_]+\s*$/.test(line))
  if(!meaningful)throw Error(`Empty Changelog section: ${section.name}`)
  return body
}
export function extractReleaseNotes(markdown,tag) {
  const {version}=releaseVersion(tag)
  const parsed=sections(markdown)
  const section=one(parsed.sections,version) ?? one(parsed.sections,'Unreleased')
  if(!section)throw Error(`No Changelog section for ${version} or Unreleased`)
  return bodyOf(parsed.lines,section)+'\n'
}
export function finalizeChangelog(markdown,tag) {
  const {version}=releaseVersion(tag)
  const parsed=sections(markdown)
  if(one(parsed.sections,version))throw Error(`Changelog already contains ${version}; refusing to overwrite it`)
  const pending=one(parsed.sections,'Unreleased')
  if(!pending)throw Error('Missing Unreleased Changelog section')
  const body=bodyOf(parsed.lines,pending)
  const before=parsed.lines.slice(0,pending.start).join('\n').trimEnd()
  const after=parsed.lines.slice(pending.end).join('\n').trim()
  return `${before}\n\n## [Unreleased]\n\n## [${version}]\n\n${body}\n${after?'\n'+after+'\n':''}`
}
if(process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  try {
    const args=process.argv.slice(2),finalize=args[0]==='--finalize'
    if(args.length!==(finalize?2:1))throw Error('Usage: node scripts/changelog.mjs [--finalize] VERSION_OR_TAG')
    const markdown=fs.readFileSync('CHANGELOG.md','utf8'),tag=args[finalize?1:0]
    if(finalize) {
      fs.writeFileSync('CHANGELOG.md',finalizeChangelog(markdown,tag))
      console.log(`Archived Unreleased as ${releaseVersion(tag).version}`)
    } else process.stdout.write(extractReleaseNotes(markdown,tag))
  } catch(error) {console.error(error.message);process.exitCode=1}
}
