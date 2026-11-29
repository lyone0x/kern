// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Popover } from './Popover'

let root: Root
let host: HTMLDivElement
let editor: HTMLTextAreaElement
let image: HTMLButtonElement
beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  host = document.createElement('div')
  editor = document.createElement('textarea')
  image = document.createElement('button')
  image.dataset.popoverAnchor = 'image'
  document.body.append(editor, image, host)
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => { root.unmount() })
  await act(async () => { vi.runOnlyPendingTimers() })
  document.body.replaceChildren()
  vi.useRealTimers(); vi.unstubAllGlobals()
})
async function show(name: string | null) {
  await act(async () => {
    root.render(name ? <Popover key={name} open onClose={() => { void show(null) }} label={name} anchor="[data-popover-anchor]" anchorElement={image}>
      <input aria-label={name} />
    </Popover> : null)
  })
  if (name) expect(document.activeElement).toBe(document.querySelector(`input[aria-label="${name}"]`))
}
async function escape() {
  await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
  expect(document.querySelector('[data-popover-surface]')).toBeNull()
}

describe('popover focus ownership', () => {
  it('restores the newest origin when an older close callback runs after both surfaces close', async () => {
    editor.focus(); await show('old')
    await escape()
    image.focus(); await show('new')
    await escape()
    // Radix defers focus restoration with setTimeout; both cleanups now run
    // with no surface in the DOM. The older callback must remain obsolete.
    await act(async () => { vi.runOnlyPendingTimers() })
    expect(document.activeElement).toBe(image)
  })
  it('does not steal focus from a newly opened surface or an outside control', async () => {
    editor.focus(); await show('old'); await escape()
    image.focus(); await show('new')
    await act(async () => { vi.runOnlyPendingTimers() })
    expect(document.activeElement).toBe(document.querySelector('input[aria-label="new"]'))
    await escape(); editor.focus()
    await act(async () => { vi.runOnlyPendingTimers() })
    expect(document.activeElement).toBe(editor)
  })
})
