import type { InputHTMLAttributes, ReactNode } from 'react'
import { Card } from '../components/ui'

export const inputClass =
  'min-h-11 w-full rounded-md border border-border bg-surface-raised px-3 text-base text-text placeholder:text-text-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent aria-invalid:border-danger'

/** A titled settings section; `aria-labelledby` makes it a named region. */
export function Section({
  id,
  title,
  children,
  tone,
}: {
  id: string
  title: string
  children: ReactNode
  tone?: 'danger'
}) {
  return (
    <Card
      role="region"
      aria-labelledby={id}
      className={`flex flex-col gap-4 ${tone === 'danger' ? 'border-danger' : ''}`}
    >
      <h2 id={id} className={`text-lg font-semibold ${tone === 'danger' ? 'text-danger' : ''}`}>
        {title}
      </h2>
      {children}
    </Card>
  )
}

/** A labelled input with optional hint and an error announced to screen readers. */
export function Field({
  id,
  label,
  hint,
  error,
  ...input
}: {
  id: string
  label: string
  hint?: string
  error?: string
} & InputHTMLAttributes<HTMLInputElement>) {
  const describedBy = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ')
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <input
        id={id}
        className={inputClass}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy || undefined}
        {...input}
      />
      {hint && (
        <p id={`${id}-hint`} className="text-xs text-text-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  )
}
