/**
 * Config fill-in renderer (#18): a rule-style grid where fixed cells are text
 * and blanks are labelled dropdowns (or text inputs for a column without
 * options). The grid scrolls sideways inside its own container on narrow
 * screens. After submit each blank is marked and its accepted values shown.
 */
import { useId } from 'react'
import { own } from '../lib/content/schema'
import type { PbqRendererProps } from './types'

const fieldClass =
  'min-h-11 w-full min-w-28 rounded-md border bg-surface-raised px-2 py-1.5 text-base text-text disabled:opacity-90'

export function ConfigFillRenderer({
  pbq,
  response,
  onChange,
  disabled,
  score,
}: PbqRendererProps<'config-fill'>) {
  const { scenario, image, columns, rows } = pbq.payload
  const uid = useId()
  const results = new Map(score?.items.map((i) => [i.id, i]))

  const set = (blank: string, value: string) => {
    // No prototype, so a blank ID like "__proto__" is stored as an own key.
    const blanks: Record<string, string> = Object.assign(Object.create(null), response.blanks)
    if (value === '') delete blanks[blank]
    else blanks[blank] = value
    onChange({ blanks })
  }

  return (
    <div className="flex flex-col gap-3">
      {scenario && <p className="text-sm text-text-muted">{scenario}</p>}
      {image && (
        <img
          src={image.src}
          alt={image.alt}
          className="max-h-72 w-full rounded-md border border-border object-contain"
        />
      )}
      {/* A scroll container must be focusable so keyboard users can scroll it. */}
      <div
        className="overflow-x-auto rounded-md border border-border"
        tabIndex={0}
        role="region"
        aria-label="Configuration table"
      >
        <table className="w-full min-w-[34rem] border-collapse text-left text-sm">
          <caption className="sr-only">Configuration table: fill in each blank cell</caption>
          <thead className="bg-surface-raised">
            <tr>
              {columns.map((c) => (
                <th key={c.id} scope="col" className="px-3 py-2 font-semibold">
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, ri) => (
              <tr key={row.id} className="border-t border-border align-top">
                {row.cells.map((cell, ci) => {
                  const column = columns[ci]
                  if (typeof cell === 'string') {
                    return (
                      <td key={ci} className="px-3 py-2">
                        {cell}
                      </td>
                    )
                  }
                  const result = results.get(cell.blank)
                  const resultId = `${uid}-${cell.blank}-result`
                  const value = own(response.blanks, cell.blank) ?? ''
                  const common = {
                    'aria-label': `Row ${ri + 1}, ${column?.label ?? `Column ${ci + 1}`}`,
                    'aria-describedby': result ? resultId : undefined,
                    disabled,
                    className: `${fieldClass} ${
                      result
                        ? result.correct
                          ? 'border-success'
                          : 'border-danger'
                        : 'border-border'
                    }`,
                  }
                  return (
                    <td key={ci} className="px-3 py-2">
                      {column?.options ? (
                        <select
                          {...common}
                          value={value}
                          onChange={(e) => set(cell.blank, e.target.value)}
                        >
                          <option value="">Choose…</option>
                          {value !== '' && !column.options.includes(value) && (
                            <option value={value} disabled>
                              (invalid) {value}
                            </option>
                          )}
                          {column.options.map((o, oi) => (
                            <option key={`${oi}-${o}`} value={o}>
                              {o}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          {...common}
                          type="text"
                          value={value}
                          autoComplete="off"
                          autoCapitalize="off"
                          spellCheck={false}
                          onChange={(e) => set(cell.blank, e.target.value)}
                        />
                      )}
                      {result && (
                        <p
                          id={resultId}
                          data-testid={`blank-result-${cell.blank}`}
                          className={`mt-1 text-xs ${result.correct ? 'text-success' : 'text-danger'}`}
                        >
                          <span className="font-semibold">
                            {result.correct ? 'Correct' : 'Incorrect'}
                          </span>
                          <span className="text-text-muted"> · Accepted: {result.expected}</span>
                        </p>
                      )}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
