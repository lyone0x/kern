// Windows release smoke: run `make build` first and close other Kern desktops.
// Both executables, the notes and both configurations belong to this temp dir.
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

assert.equal(process.platform, 'win32')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kern-ipc-smoke-'))
const notes = path.join(tmp, 'Notes'), outside = path.join(tmp, 'Detached'), otherClient = path.join(tmp, 'OtherCLI')
const data = path.join(tmp, 'data'), session = path.join(data, 'session.json')
const gui = path.join(tmp, 'kern.exe'), cli = path.join(tmp, 'kern-cli.exe'), onlineOnly = path.join(otherClient, 'kern-cli.exe')
const human = path.join(notes, 'human.md'), other = path.join(notes, 'other.md'), detached = path.join(outside, '外部 笔记.md')
const writeJSON = (file, data) => fs.writeFileSync(file, JSON.stringify(data))
const json = file => JSON.parse(fs.readFileSync(file, 'utf8'))
let main, exited, passed = false

function command(exe, args, code) {
  const result = spawnSync(exe, ['cli', ...args, '--json'], { encoding: 'utf8', timeout: 20000, windowsHide: true })
  assert.equal(result.status, code ? 2 : 0, result.error?.message || result.stdout + result.stderr)
  const r = JSON.parse(result.stdout)
  if (code) { assert.equal(r.ok, false); assert.equal(r.error.code, code); return }
  assert(r.ok); return r.data
}
async function until(check, description) {
  let last
  for (const end = Date.now() + 15000; Date.now() < end; await delay(75)) {
    try { const value = check(); if (value) return value } catch (e) { last = e }
  }
  throw Error(`Timed out: ${description}${last ? ': ' + last.message : ''}`)
}
function relaunch(...args) {
  const r = spawnSync(gui, args, { cwd: outside, encoding: 'utf8', timeout: 18000 })
  assert.equal(r.status, 0, r.error?.message || r.stderr)
  assert.equal(main.exitCode, null, 'primary exited')
}
// Only operate on the native HWND of the child PID we created; never by title alone.
function windowState(action = 'inspect') {
  const ps = `$ErrorActionPreference='Stop'; $p=Get-Process -Id ${main.pid}; $h=$p.MainWindowHandle; if (!$h -or $p.MainWindowTitle -ne 'Kern'){throw 'Owned window not ready'}; Add-Type @'\nusing System; using System.Runtime.InteropServices; public static class K { [DllImport("user32")] public static extern bool IsIconic(IntPtr h); [DllImport("user32")] public static extern bool ShowWindowAsync(IntPtr h,int n); [DllImport("user32")] public static extern IntPtr GetForegroundWindow(); }\n'@\n` +
    (action === 'minimize' ? '[void][K]::ShowWindowAsync($h,6);' : action === 'close' ? '[void]$p.CloseMainWindow();' : '') +
    '@{minimized=[K]::IsIconic($h);foreground=([K]::GetForegroundWindow() -eq $h)} | ConvertTo-Json -Compress'
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { encoding: 'utf8', windowsHide: true, timeout: 6000 })
  assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout)
}
try {
  for (const d of [notes, outside, data, path.join(otherClient, 'data')]) fs.mkdirSync(d, { recursive: true })
  for (const name of ['kern.exe', 'kern-cli.exe']) fs.copyFileSync(fileURLToPath(new URL(`../dist/${name}`, import.meta.url)), path.join(tmp, name))
  fs.copyFileSync(cli, onlineOnly)
  // An online request must not even need the calling binary's local config.
  fs.writeFileSync(path.join(otherClient, 'data', 'config.json'), 'not JSON')
  fs.writeFileSync(human, '# Human\noriginal\n'); fs.writeFileSync(other, '# Other\n'); fs.writeFileSync(detached, '# 外部\n')
  writeJSON(path.join(data, 'config.json'), { roots: [notes], autoSave: false })
  writeJSON(session, { tabs: [human, other], activePath: other, collapsedRoots: [notes] })
  const info = ['workspace', 'info']
  const pre = command(cli, info); assert.equal(pre.mode, 'offline', 'Close the running Kern desktop first'); assert.deepEqual(pre.allowedRoots, [notes])
  main = spawn(gui, [human], { cwd: tmp, stdio: 'ignore' })
  exited = new Promise((resolve, reject) => { main.once('error', reject); main.once('exit', resolve) })
  await until(() => command(onlineOnly, info)?.mode === 'online', 'online Named Pipe')
  assert.deepEqual(command(onlineOnly, info).allowedRoots, [notes])
  await until(() => json(session).activePath === human, 'explicit cold-open path activates existing restored tab')
  assert.equal(command(onlineOnly, ['doc', 'outline', '--path', human]).sections[0].title, 'Human')
  command(onlineOnly, ['doc', 'read', '--path', path.join(notes, 'missing.md')], 'NOT_FOUND')
  command(onlineOnly, ['doc', 'read', '--path', detached], 'OUT_OF_WORKSPACE')
  // The live editor is now consulted for every online write.
  const fresh = path.join(notes, 'new.md'), create = ['doc', 'create', '--path', fresh, '--content', 'from CLI']
  assert.equal(command(onlineOnly, create).status, 'applied'); assert.equal(fs.readFileSync(fresh,'utf8'),'from CLI')
  console.log('PASS online: desktop config, disk outline, authority and cold-open tab')
  relaunch(path.basename(detached)); await until(() => json(session).activePath === detached, 'relative external path in calling working directory')
  assert.deepEqual(json(session).tabs, [human, other, detached]); assert.deepEqual(json(session).collapsedRoots, [notes])
  command(onlineOnly, ['doc', 'read', '--path', detached], 'OUT_OF_WORKSPACE')
  relaunch(human, detached); relaunch(detached)
  windowState('minimize'); await until(() => windowState().minimized, 'primary minimized')
  assert.equal(command(onlineOnly, ['search', '--mode', 'content', '--query', 'original']).matches[0].path, human)
  const quiet = windowState(); assert(quiet.minimized && !quiet.foreground, 'agent call raised the human window')
  relaunch(); await until(() => !windowState().minimized, 'human launch restores window')
  assert.deepEqual(json(session).tabs, [human, other, detached]); assert.equal(json(session).activePath, detached)
  console.log('PASS second GUI: existing PID, ordered detached tab, duplicate reuse, no new root; CLI leaves window minimized, human launch restores')
  windowState('close'); await until(() => main.exitCode !== null, 'normal exit'); assert.equal(await exited, 0)
  assert.equal(command(cli, info).mode, 'offline'); command(cli, ['doc','create','--path',path.join(notes,'offline.md'),'--content','offline']); assert.equal(fs.readFileSync(path.join(notes,'offline.md'),'utf8'),'offline')
  command(onlineOnly, info, 'CONFIG_ERROR') // its invalid config only matters after the pipe is gone
  console.log('PASS shutdown: GUI exited, pipe and writer lease released, same CLI can write offline')
  passed = true
} finally {
  if (main && main.exitCode === null) { try { windowState('close') } catch {} }
  if (main && main.exitCode === null) {
    for (let i = 0; i < 40 && main.exitCode === null; i++) await delay(100)
    if (main.exitCode === null) { main.kill(); await exited }
  }
  if (passed) await fs.promises.rm(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 })
  else console.error('Isolated inputs and host log retained:', tmp)
}
