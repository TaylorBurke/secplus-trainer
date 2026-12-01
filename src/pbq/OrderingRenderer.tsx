import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core'
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { useEffect, useRef } from 'react'
import { Badge, Button } from '../components/ui'
import { reorderOnDrop } from './reorder'
import type { PbqRendererProps } from './types'

const CSS_ESCAPE = (v: string) => v.replace(/["\\]/g, '\\$&')

/**
 * Ordering renderer (#16). Full variant: every item is in one sortable list.
 * Subset variant (`payload.pick`): the learner adds up to `pick` items from a
 * pool, then orders them. Drag by the handle (pointer, touch or keyboard:
 * Space to lift, arrows to move, Space to drop) or use the move buttons.
 * After submit the list is read-only with each position marked, and the
 * correct order is shown beneath it.
 */
export function OrderingRenderer({
  pbq,
  response,
  onChange,
  disabled,
  score,
}: PbqRendererProps<'ordering'>) {
  const { items, pick } = pbq.payload
  const labels = new Map(items.map((i) => [i.id, i.label]))
  const label = (id: string) => labels.get(id) ?? id
  const order = response.order
  const limit = pick ?? items.length
  const pool = pick === undefined ? [] : items.filter((i) => !order.includes(i.id))

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  const root = useRef<HTMLDivElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  // Where focus should land after the next render of an Add/Remove.
  const focusNext = useRef<{ kind: 'add' | 'remove'; index: number }>(null)
  useEffect(() => {
    const want = focusNext.current
    if (!want) return
    focusNext.current = null
    const buttons = root.current?.querySelectorAll<HTMLButtonElement>(
      `[data-ordering="${want.kind}"]:not(:disabled)`,
    )
    const target =
      buttons && buttons.length > 0 ? buttons[Math.min(want.index, buttons.length - 1)] : null
    ;(target ?? heading.current)?.focus()
  }, [order])

  // After a move button is used, keep focus on that row's buttons even if the
  // one pressed is now disabled at the edge of the list.
  const focusMoved = useRef<{ id: string; dir: 'up' | 'down' }>(null)
  useEffect(() => {
    const want = focusMoved.current
    if (!want) return
    focusMoved.current = null
    const row = root.current?.querySelector(`[data-row-id="${CSS_ESCAPE(want.id)}"]`)
    const pick = (d: string) =>
      row?.querySelector<HTMLButtonElement>(`[data-dir="${d}"]:not(:disabled)`)
    ;(pick(want.dir) ?? pick(want.dir === 'up' ? 'down' : 'up'))?.focus()
  }, [order])

  const move = (from: number, to: number) => {
    if (disabled || from < 0 || to < 0 || to >= order.length) return
    focusMoved.current = { id: order[from], dir: to < from ? 'up' : 'down' }
    onChange({ order: arrayMove(order, from, to) })
  }

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    const next = reorderOnDrop(order, String(active.id), over ? String(over.id) : null)
    if (next && !disabled) onChange({ order: next })
  }

  const add = (id: string, poolIndex: number) => {
    focusNext.current = { kind: 'add', index: poolIndex }
    if (!disabled && order.length < limit) onChange({ order: [...order, id] })
  }
  const remove = (id: string) => {
    focusNext.current = { kind: 'remove', index: order.indexOf(id) }
    if (!disabled) onChange({ order: order.filter((x) => x !== id) })
  }

  return (
    <div ref={root} className="flex flex-col gap-4">
      {pick !== undefined && !disabled && (
        <section aria-labelledby="ordering-pool" className="flex flex-col gap-2">
          <h3 id="ordering-pool" className="text-sm font-semibold">
            Available steps
          </h3>
          <p className="text-sm text-text-muted">
            Choose {pick} to include. {order.length} of {pick} chosen.
          </p>
          {pool.length === 0 ? (
            <p className="text-sm text-text-muted">No steps left to choose from.</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {pool.map((item, poolIndex) => (
                <li
                  key={item.id}
                  className="flex items-center justify-between gap-2 rounded-md border border-border bg-surface px-3 py-1"
                >
                  <span className="min-w-0 break-words">{item.label}</span>
                  <Button
                    variant="secondary"
                    disabled={order.length >= limit}
                    aria-label={`Add ${item.label}`}
                    data-ordering="add"
                    onClick={() => add(item.id, poolIndex)}
                  >
                    Add
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <section aria-labelledby="ordering-list" className="flex flex-col gap-2">
        <h3
          id="ordering-list"
          ref={heading}
          tabIndex={-1}
          className="text-sm font-semibold focus-visible:outline-2 focus-visible:outline-accent"
        >
          Your order
        </h3>
        {order.length === 0 ? (
          <p className="rounded-md border border-dashed border-border px-3 py-4 text-sm text-text-muted">
            Nothing chosen yet.
          </p>
        ) : (
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
            <SortableContext items={order} strategy={verticalListSortingStrategy}>
              <ol aria-label="Your order" className="flex flex-col gap-2">
                {order.map((id, i) => (
                  <Row
                    key={id}
                    id={id}
                    index={i}
                    count={order.length}
                    text={label(id)}
                    disabled={disabled}
                    removable={pick !== undefined}
                    // Scored items are one per solution position, in order, so index i is position i.
                    correct={score?.items[i]?.correct}
                    onMove={(to) => move(i, to)}
                    onRemove={() => remove(id)}
                  />
                ))}
              </ol>
            </SortableContext>
          </DndContext>
        )}
      </section>

      {score && (
        <section aria-labelledby="ordering-solution" className="flex flex-col gap-2">
          <h3 id="ordering-solution" className="text-sm font-semibold">
            Correct order
          </h3>
          <ol aria-label="Correct order" className="flex flex-col gap-2">
            {pbq.solution.order.map((id, i) => (
              <li
                key={id}
                className="flex items-center gap-2 rounded-md border border-border bg-surface px-3 py-2"
              >
                <span className="w-6 text-sm text-text-muted">{i + 1}.</span>
                <span className="min-w-0 break-words">{label(id)}</span>
              </li>
            ))}
          </ol>
        </section>
      )}
    </div>
  )
}

interface RowProps {
  id: string
  index: number
  count: number
  text: string
  disabled: boolean
  removable: boolean
  correct?: boolean
  onMove: (to: number) => void
  onRemove: () => void
}

function Row({ id, index, count, text, disabled, removable, correct, onMove, onRemove }: RowProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id, disabled })
  const tone =
    correct === undefined ? 'border-border' : correct ? 'border-success' : 'border-danger'
  return (
    <li
      ref={setNodeRef}
      data-row-id={id}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`flex flex-wrap items-center gap-x-2 gap-y-0 rounded-md border bg-surface-raised px-2 py-1 ${tone} ${
        isDragging ? 'relative z-10 opacity-80' : ''
      }`}
    >
      {!disabled && (
        <button
          type="button"
          ref={setActivatorNodeRef}
          aria-label={`Drag ${text}`}
          className="inline-flex min-h-11 min-w-11 shrink-0 touch-none items-center justify-center rounded-md text-text-muted hover:text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          {...attributes}
          {...listeners}
        >
          <span aria-hidden="true">⋮⋮</span>
        </button>
      )}
      <span className="w-6 shrink-0 text-sm text-text-muted">{index + 1}.</span>
      <span className="min-w-32 flex-1 break-words">{text}</span>
      {correct !== undefined && (
        <Badge tone={correct ? 'success' : 'danger'}>{correct ? 'Correct' : 'Incorrect'}</Badge>
      )}
      {!disabled && (
        <div className="flex shrink-0 gap-1">
          <Button
            variant="ghost"
            className="min-w-11 px-2"
            aria-label={`Move ${text} up`}
            disabled={index === 0}
            data-dir="up"
            onClick={() => onMove(index - 1)}
          >
            <span aria-hidden="true">↑</span>
          </Button>
          <Button
            variant="ghost"
            className="min-w-11 px-2"
            aria-label={`Move ${text} down`}
            disabled={index === count - 1}
            data-dir="down"
            onClick={() => onMove(index + 1)}
          >
            <span aria-hidden="true">↓</span>
          </Button>
          {removable && (
            <Button
              variant="ghost"
              className="min-w-11 px-2"
              aria-label={`Remove ${text}`}
              data-ordering="remove"
              onClick={onRemove}
            >
              <span aria-hidden="true">×</span>
            </Button>
          )}
        </div>
      )}
    </li>
  )
}
