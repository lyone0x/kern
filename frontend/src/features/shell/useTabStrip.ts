import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react'

// The strip's flex basis depends on count, not on its compact contents, so
// switching presentation cannot change the measured width and oscillate.
export function useTabStrip(count: number, active: string | null, enabled = true) {
  const ref = useRef<HTMLDivElement>(null)
  const [compact, setCompact] = useState(false)
  useLayoutEffect(() => {
    const strip = ref.current
    if (!strip || !enabled) return
    const measure = () => setCompact(count > 0 && (strip.clientWidth - Math.max(0, count - 1) * 4) / count < 78)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(strip)
    return () => observer.disconnect()
  }, [count, enabled])
  useLayoutEffect(() => {
    const strip = ref.current
    if (!strip || !enabled) return
    const reveal = () => strip.querySelector('[aria-selected="true"]')?.closest('.tab')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    reveal()
    const observer = new ResizeObserver(reveal)
    observer.observe(strip)
    // A normal vertical wheel also navigates the strip once icon-sized tabs no
    // longer fit. Do not interfere with Ctrl+wheel or native horizontal input.
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.shiftKey || event.deltaX || strip.scrollWidth <= strip.clientWidth) return
      event.preventDefault()
      strip.scrollLeft += event.deltaY * (event.deltaMode === 1 ? 28 : event.deltaMode === 2 ? strip.clientWidth : 1)
    }
    strip.addEventListener('wheel', wheel, { passive: false })
    return () => { observer.disconnect(); strip.removeEventListener('wheel', wheel) }
  }, [active, count, compact, enabled])
  return { ref, compact, style: { '--tab-count': count } as CSSProperties }
}
