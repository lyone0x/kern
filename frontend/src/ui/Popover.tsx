import * as RadixPopover from '@radix-ui/react-popover'
import { useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'

interface PopoverProps {
  open: boolean
  onClose(): void
  label: string
  anchor: string
  anchorElement?: HTMLElement
  side?: 'top' | 'bottom'
  point?: { x: number; y: number }
  fallbackAnchor?: string
  align?: 'start' | 'end'
  role?: 'dialog' | 'menu'
  className?: string
  children: ReactNode
}

// A closed surface cannot regain focus ownership after a newer one has opened,
// even when both are gone by the time Radix runs its deferred cleanup.
let latestFocusOwner: object | null = null

/** Shared, non-modal surface for compact menus, pickers and search. */
export function Popover({ open, ...props }: PopoverProps) {
  return open ? <OpenPopover key={`${props.anchor}:${props.point?.x ?? ''}:${props.point?.y ?? ''}`} {...props} /> : null
}

function OpenPopover({ onClose, label, anchor, anchorElement, side = 'bottom', point, fallbackAnchor = '[data-popover-anchor="workspace"]', align = 'start', role = 'dialog', className = '', children }: Omit<PopoverProps, 'open'>) {
  const [origin] = useState(() => {
    const focused = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const visible = (element: HTMLElement | null) => element?.isConnected && element.getClientRects().length ? element : null
    const candidates = [...document.querySelectorAll<HTMLElement>(anchor)]
    const trigger = visible(anchorElement ?? null) ?? visible(focused?.matches(anchor) ? focused : null)
      ?? candidates.map(visible).find(Boolean)
      ?? visible(document.querySelector<HTMLElement>(fallbackAnchor))
    return { focused, trigger }
  })
  const focusOwner = useRef({})
  useLayoutEffect(() => { latestFocusOwner = focusOwner.current }, [])
  const anchorRef = useRef(point ? { getBoundingClientRect: () => new DOMRect(point.x, point.y, 0, 0) } : origin.trigger ?? null)
  const interactedOutside = useRef(false)
  return <RadixPopover.Root open modal={false} onOpenChange={value => { if (!value) onClose() }}>
    <RadixPopover.Anchor virtualRef={anchorRef} />
    <RadixPopover.Portal>
      <RadixPopover.Content data-popover-surface className={`popover ${className}`} role={role} aria-label={label} aria-describedby={undefined}
        side={side} align={align} sideOffset={4} collisionPadding={6}
        onInteractOutside={event => {
          interactedOutside.current = true
          // Radix defers pointer dismissal until click. An overlay trigger owns that
          // click, so the outgoing surface must not close the newly opened surface.
          if (event.target instanceof Element && (
            event.target.closest('[data-popover-surface]')
            || (event.detail.originalEvent.type === 'pointerdown'
              && event.target.closest('[data-popover-anchor][aria-haspopup="dialog"]'))
          )) event.preventDefault()
        }}
        onCloseAutoFocus={event => {
          event.preventDefault()
          // A replacement surface owns focus. Radix schedules this cleanup after
          // unmount, so restoring the old trigger here would dismiss its replacement.
          if (latestFocusOwner !== focusOwner.current || interactedOutside.current || document.querySelector('[data-popover-surface]')) return
          const previous = origin.focused
          // An inline editor or safety dialog opened by a menu action now owns focus.
          const current = document.activeElement
          if (current instanceof HTMLElement && current !== document.body && current !== previous && !current.closest('[data-popover-surface]')) return
          const target = previous?.isConnected && previous !== document.body ? previous
            : document.querySelector<HTMLElement>('.ProseMirror[role="textbox"], .source-editor .cm-content') ?? origin.trigger
          target?.focus({ preventScroll: true })
        }}
        onKeyDown={event => {
          if (role !== 'menu' || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
          const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled), [role="menuitemcheckbox"]:not(:disabled)')]
          if (!items.length) return
          event.preventDefault()
          const index = items.indexOf(document.activeElement as HTMLButtonElement)
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
            : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
          items[next].focus()
        }}>
        {children}
      </RadixPopover.Content>
    </RadixPopover.Portal>
  </RadixPopover.Root>
}
