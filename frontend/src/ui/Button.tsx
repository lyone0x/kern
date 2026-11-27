import type { ButtonHTMLAttributes, ReactNode } from 'react'

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  label: string
  children: ReactNode
  active?: boolean
}
export function IconButton({ label, active, children, className = '', ...props }: IconButtonProps) {
  return <button type="button" title={label} aria-label={label} className={`icon-button ${active ? 'active' : ''} ${className}`} {...props}>{children}</button>
}
