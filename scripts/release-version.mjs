// One version source for local builds and tag builds; never rewrite source files.
import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
export function releaseVersion(input = JSON.parse(fs.readFileSync(path.join(root,'frontend/package.json'))).version) {
  const match = /^(?:v)?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/.exec(input)
  if (!match || match[4]?.split('.').some(s => /^\d+$/.test(s) && s.length > 1 && s[0] === '0')) throw Error('Use vMAJOR.MINOR.PATCH or vMAJOR.MINOR.PATCH-prerelease (no build metadata)')
  const numbers = match.slice(1,4).map(Number)
  if (numbers.some((n,i) => !Number.isSafeInteger(n) || n > [255,255,65535][i])) throw Error('Version exceeds Windows Installer limits: 255.255.65535')
  const version = input.replace(/^v/,'')
  return {version, windowsVersion: numbers.join('.')+'.0', prerelease: !!match[4]}
}
export function writeResources(dir, info) {
  fs.mkdirSync(dir,{recursive:true})
  const resource = JSON.parse(fs.readFileSync(path.join(root,'build/windows/info.json')))
  resource.fixed.file_version = resource.fixed.product_version = info.windowsVersion
  for (const value of Object.values(resource.info)) value.ProductVersion = value.FileVersion = info.version
  fs.writeFileSync(path.join(dir,'info.json'),JSON.stringify(resource))
  const manifest = fs.readFileSync(path.join(root,'build/windows/kern.manifest'),'utf8')
    .replace(/(<assemblyIdentity type="win32" name="Kern.Editor" version=")[^"]+/, '$1'+info.windowsVersion)
  fs.writeFileSync(path.join(dir,'kern.manifest'),manifest)
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const info = releaseVersion(process.argv[2] || undefined)
  if (process.argv[3]) writeResources(process.argv[3],info)
  console.log(JSON.stringify(info))
}
