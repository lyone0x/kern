// Local artwork for the native NSIS wizard, from Kern's approved SVG.
import fs from 'node:fs'
import path from 'node:path'
import {createRequire} from 'node:module'
const {Resvg} = createRequire(new URL('../frontend/package.json', import.meta.url))('@resvg/resvg-js')
const out = process.argv[2]
if (!out) throw Error('Pass an installer asset directory')
fs.mkdirSync(out, {recursive: true})
const logo = fs.readFileSync(new URL('../frontend/public/icons/kern-full.svg', import.meta.url))
function bitmap(name, width, height, size, left, top, sidebar = 0) {
  const stride = (width * 3 + 3) & ~3, pixels = Buffer.alloc(stride * height), header = Buffer.alloc(54)
  header.write('BM'); header.writeUInt32LE(header.length + pixels.length, 2); header.writeUInt32LE(54, 10)
  header.writeUInt32LE(40, 14); header.writeInt32LE(width, 18); header.writeInt32LE(height, 22)
  header.writeUInt16LE(1, 26); header.writeUInt16LE(24, 28); header.writeUInt32LE(pixels.length, 34)
  const rendered = new Resvg(logo, {fitTo: {mode: 'width', value: size}}).render(), rgba = rendered.pixels
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const bg = x < sidebar ? [233, 235, 239] : [255, 255, 255]
    const sx = x - left, sy = y - top, position = (height - 1 - y) * stride + x * 3
    const index = (sy * rendered.width + sx) * 4
    const alpha = sx >= 0 && sy >= 0 && sx < rendered.width && sy < rendered.height ? rgba[index + 3] / 255 : 0
    for (let c = 0; c < 3; c++) pixels[position + 2 - c] = Math.round(bg[c] * (1 - alpha) + (alpha ? rgba[index + c] * alpha : 0))
  }
  fs.writeFileSync(path.join(out, name), Buffer.concat([header, pixels]))
}
bitmap('wizard.bmp', 164, 314, 64, 50, 44, 164)
bitmap('header.bmp', 150, 57, 32, 104, 12)
