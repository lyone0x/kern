import * as RadixDialog from '@radix-ui/react-dialog'
import { X } from 'lucide-react'
import { useRef } from 'react'
import type { ReactNode } from 'react'

export function Dialog({ open, onClose, title, description, children, className = '', showTitle = true }: {
  open: boolean; onClose(): void; title: string; description: string; children: ReactNode; className?: string; showTitle?: boolean
}) {
  const previousFocus = useRef<HTMLElement | null>(null)
  return <RadixDialog.Root open={open} onOpenChange={value => { if (!value) onClose() }}>
    <RadixDialog.Portal>
      <RadixDialog.Overlay className="dialog-scrim" />
      <RadixDialog.Content className={`dialog-card ${className}`} onOpenAutoFocus={() => {
        const focused = document.activeElement
        if (focused instanceof HTMLElement && !focused.closest('[role="dialog"]')) previousFocus.current = focused
      }} onCloseAutoFocus={event => {
        event.preventDefault()
        const target = previousFocus.current?.isConnected ? previousFocus.current
          : document.querySelector<HTMLElement>('.ProseMirror[role="textbox"], .source-editor .cm-content')
        target?.focus({ preventScroll: true })
      }}>
        {showTitle ? <div className="dialog-heading">
          <RadixDialog.Title>{title}</RadixDialog.Title>
          <RadixDialog.Close className="icon-button" aria-label="关闭弹窗"><X size={15} /></RadixDialog.Close>
        </div> : <RadixDialog.Title className="sr-only">{title}</RadixDialog.Title>}
        <RadixDialog.Description className="sr-only">{description}</RadixDialog.Description>
        {children}
      </RadixDialog.Content>
    </RadixDialog.Portal>
  </RadixDialog.Root>
}
