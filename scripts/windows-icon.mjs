// Build-time only. Render each frame at its final pixel size from the approved SVG.
import fs from 'node:fs'
import { createRequire } from 'node:module'
const { Resvg } = createRequire(new URL('../frontend/package.json', import.meta.url))('@resvg/resvg-js')
const sizes = [16, 24, 32, 48, 64, 128, 256]
const images = sizes.map(size => {
  const svg = fs.readFileSync(new URL(`../frontend/public/icons/kern-${size <= 32 ? 'small' : 'full'}.svg`, import.meta.url))
  return new Resvg(svg, {fitTo:{mode:'width', value:size}}).render().asPng()
})
const table = Buffer.alloc(6 + 16 * sizes.length)
table.writeUInt16LE(1, 2); table.writeUInt16LE(sizes.length, 4)
let offset = table.length
for (const [i, image] of images.entries()) {
  const p = 6 + i * 16
  table[p] = table[p + 1] = sizes[i] % 256
  table.writeUInt16LE(1, p + 4); table.writeUInt16LE(32, p + 6)
  table.writeUInt32LE(image.length, p + 8); table.writeUInt32LE(offset, p + 12); offset += image.length
}
if (!process.argv[2]) throw Error('Pass an output .ico path')
fs.writeFileSync(process.argv[2], Buffer.concat([table, ...images]))
