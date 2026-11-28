import fs from 'node:fs'
import assert from 'node:assert/strict'

// Compare the actual PE resource data, not just the standalone ICO header.
export function checkResources(exe, generatedIcon, {installer = false} = {}) {
  const pe = fs.readFileSync(exe), icon = fs.readFileSync(generatedIcon)
  const header = pe.readUInt32LE(60), opt = header + 24
  const magic = pe.readUInt16LE(opt)
  assert(installer ? magic === 0x10b || magic === 0x20b : magic === 0x20b, 'unexpected PE architecture')
  assert.equal(pe.readUInt16LE(opt+68), 2, 'desktop must use the GUI subsystem')
  const sections = opt + pe.readUInt16LE(header + 20)
  function raw(rva) {
    for (let i=0; i<pe.readUInt16LE(header+6); i++) {
      const s=sections+i*40, base=pe.readUInt32LE(s+12)
      if (rva>=base && rva<base+pe.readUInt32LE(s+16)) return pe.readUInt32LE(s+20)+rva-base
    } throw Error('Resource RVA outside section')
  }
  const base = raw(pe.readUInt32LE(opt+(magic === 0x20b ? 112 : 96)+16))
  function entries(dir) {
    const p=base+dir, count=pe.readUInt16LE(p+12)+pe.readUInt16LE(p+14)
    return Array.from({length:count},(_,i)=>[pe.readUInt32LE(p+16+8*i), pe.readUInt32LE(p+20+8*i)&0x7fffffff])
  }
  const resources={}
  for (const [type,dir] of entries(0)) for (const [id,sub] of entries(dir)) for (const [,entry] of entries(sub)) {
    const p=base+entry, start=raw(pe.readUInt32LE(p)); (resources[type]??={})[id]=pe.subarray(start,start+pe.readUInt32LE(p+4))
  }
  assert.match(Object.values(resources[24])[0].toString(), installer ? /PerMonitorV2|true\/pm/i : /permonitorv2/i)
  const group=Object.values(resources[14])[0], frames=new Map()
  for(let i=0;i<icon.readUInt16LE(4);i++){const p=6+16*i, offset=icon.readUInt32LE(p+12);frames.set(icon[p]||256,icon.subarray(offset,offset+icon.readUInt32LE(p+8)))}
  const sizes=[]
  for(let i=0;i<group.readUInt16LE(4);i++){const p=6+14*i, size=group[p]||256;sizes.push(size);assert.deepEqual(resources[3][group.readUInt16LE(p+12)],frames.get(size),'wrong artwork for frame '+size)}
  assert.deepEqual(sizes.sort((a,b)=>a-b),[16,24,32,48,64,128,256])
}
