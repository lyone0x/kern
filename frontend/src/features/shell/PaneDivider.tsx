import { useEffect, useRef } from 'react'
import { useAppStore } from '../../app/store'
import { paneSizes, type Side } from '../../app/readingLayout'

/** Sits over the existing frame gap, so showing a handle never shifts the cards. */
export function PaneDivider({ side }: { side: Side }) {
  const width = useAppStore(s => side === 'left' ? s.leftWidth : s.rightWidth)
  const set = useAppStore(s => s.setPaneWidth)
  const gesture = useRef<AbortController | null>(null)
  useEffect(() => () => gesture.current?.abort(), [])
  const { min, max } = paneSizes[side], sign = side === 'left' ? 1 : -1
  const label = side === 'left' ? '文件树宽度' : '大纲宽度'
  return <div className={`pane-divider ${side}`} role="separator" tabIndex={0} title={label} aria-label={label}
    aria-orientation="vertical" aria-valuemin={min} aria-valuemax={max} aria-valuenow={width}
    onPointerDown={e => {
      if (e.button !== 0 || !e.isPrimary) return
      const { pointerId, clientX: start, currentTarget: divider } = e
      gesture.current?.abort()
      const controller = new AbortController(), options = { signal: controller.signal, capture: true }
      gesture.current = controller
      const stop = () => controller.abort()
      const move = (event: PointerEvent) => {
        if (event.pointerId === pointerId) set(side, width + (event.clientX - start) * sign)
      }
      // WebView2 can send the next move to the adjacent card despite capture.
      // Track this pointer at the window until release, cancellation or blur.
      window.addEventListener('pointermove', move, options)
      window.addEventListener('pointerup', event => { if (event.pointerId === pointerId) { move(event); stop() } }, options)
      window.addEventListener('pointercancel', event => { if (event.pointerId === pointerId) stop() }, options)
      window.addEventListener('blur', stop, { signal: controller.signal })
      divider.setPointerCapture(pointerId)
    }} onKeyDown={e => {
      const next = e.key === 'Home' ? min : e.key === 'End' ? max : e.key === 'ArrowLeft' ? width - sign * 8 : e.key === 'ArrowRight' ? width + sign * 8 : null
      if (next !== null) { e.preventDefault(); set(side, next) }
    }} />
}
