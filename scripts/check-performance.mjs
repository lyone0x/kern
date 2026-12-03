// Compare the captured samples with the PRD. No averaging away slow trials.
import assert from 'node:assert/strict'
import fs from 'node:fs'

if (process.argv.length !== 4) throw Error('Usage: node scripts/check-performance.mjs RELEASE_LOG EDITOR_LOG')
function record(file) {
  const bytes = fs.readFileSync(file)
  // Windows PowerShell 5 Tee-Object defaults to UTF-16LE; PS7 and bash use UTF-8.
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf16le' : 'utf8'
  const line = bytes.toString(encoding).split(/\r?\n/).map(s => s.trim()).find(s => s.startsWith('{'))
  assert(line, `Missing measurement in ${file}`)
  return JSON.parse(line)
}
const release = record(process.argv[2]), editor = record(process.argv[3])
let passed = true
function measure(label, samples, count, limit, good) {
  assert(Array.isArray(samples) && samples.length >= count, `Incomplete sample set: ${label}`)
  assert(samples.every(v => Number.isFinite(v) && v > 0), `Invalid sample: ${label}`)
  const ok = samples.every(good)
  passed &&= ok
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label} (${limit}): ${samples.map(v => v.toFixed(1)).join(', ')}`)
}
assert.equal(release.residualChildren, 0, 'desktop did not shut down cleanly')
assert(release.memory.processes > 1, 'missing WebView2 children')
assert.equal(release.memory.privateSamples, release.memory.processes, 'incomplete process-tree sample')
assert.equal(release.dpi, editor.nativeDpi, 'release and editor measurements on different DPI')
assert.equal(editor.nativeDpi, editor.dpr * 96, 'native DPI differs from measured WebView2')
assert(editor.largeBytes >= 524288 && editor.largeLines >= 5000, 'large-file fixture too small')
measure('Fresh GUI to restored body / ms', [release.coldInteractiveMs], 1, '<=350', v => v <= 350)
measure('Second instance to body / ms', [release.secondReadyMs], 1, '<=80', v => v <= 80)
measure('GUI + WebView2 private working set / MB', [release.memory.privateWorkingSetBytes/1e6], 1, '<=120', v => v <= 120)
// Archived pre-HTTP measurements may still include CLI samples.
if (release.cliMs) for (const name of ['read', 'outline', 'patch']) {
  measure(`Offline CLI ${name} / ms`, release.cliMs[name], 5, '<=30', v => v <= 30)
}
measure('Quick open first 50 / ms', editor.quick10000, 5, '<=15', v => v <= 15)
measure('Full-text first result / ms', editor.full256, 3, '<=150', v => v <= 150)
measure('Large file editable / ms', editor.largeClickMs, 3, '<50', v => v < 50)
measure('Large file scroll frame callbacks / s', [editor.frames.fps], 1, '>=60', v => v >= 60)
measure('Large file scroll p95 frame interval / ms', [editor.frames.p95Ms], 1, '<=16.67', v => v <= 1000/60)
if (!passed) process.exitCode = 1
