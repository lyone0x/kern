export const paneSizes = { left: { min: 180, max: 360, initial: 236 }, right: { min: 160, max: 320, initial: 210 } } as const
export type Side = keyof typeof paneSizes
export function paneWidth(side: Side, width?: number) {
  const { initial, min, max } = paneSizes[side]
  return width && Number.isFinite(width) ? Math.max(min, Math.min(max, Math.round(width))) : initial
}
export function bodySize(size?: number) { return size && Number.isFinite(size) ? Math.max(10, Math.min(32, Math.round(size))) : 15 }
export type ReadingPrefs = { leftWidth: number; rightWidth: number; fontSize: number; width: 'standard' | 'wide' | 'full' }
export function previewPreferences(): ReadingPrefs {
  let raw: Partial<ReadingPrefs> = {}
  try { raw = JSON.parse(localStorage.getItem('kern.preview.reading') ?? '{}') || {} } catch { /* Optional in preview. */ }
  return { leftWidth: paneWidth('left', raw.leftWidth), rightWidth: paneWidth('right', raw.rightWidth), fontSize: bodySize(raw.fontSize),
    width: raw.width === 'wide' || raw.width === 'full' ? raw.width : 'standard' }
}
export function rememberReading({ leftWidth, rightWidth, width, fontSize }: ReadingPrefs) {
  try { localStorage.setItem('kern.preview.reading', JSON.stringify({ leftWidth, rightWidth, width, fontSize })) } catch { /* Preview only. */ }
}
