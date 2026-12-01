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
import { Badge, Button } from '../components/ui'
import type { PbqRendererProps } from './types'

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

  const move = (from: number, to: number) => {
    if (disabled || from < 0 || to < 0 || to >= order.length) return
    onChange({ order: arrayMove(order, from, to) })
  }

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return
    move(order.indexOf(String(active.id)), order.indexOf(String(over.id)))
  }

  const add = (id: string) => {
    if (!disabled && order.length < limit) onChange({ order: [...order, id] })
  }
  const remove = (id: string) => {
    if (!disabled) onChange({ order: order.filter((x) => x !== id) })
  }

  return (
    <div className="flex flex-col gap-4">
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
              {pool.map((item) => (
                <li
                  key={item.id}
                  className="flex items-center justify-between gap-2 rounded-md border border-border bg-surface px-3 py-1"
                >
                  <span className="min-w-0 break-words">{item.label}</span>
                  <Button
                    variant="secondary"
                    disabled={order.length >= limit}
                    aria-label={`Add ${item.label}`}
                    onClick={() => add(item.id)}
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
        <h3 id="ordering-list" className="text-sm font-semibold">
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
            aria-disabled={index === 0}
            onClick={() => onMove(index - 1)}
          >
            <span aria-hidden="true">↑</span>
          </Button>
          <Button
            variant="ghost"
            className="min-w-11 px-2"
            aria-label={`Move ${text} down`}
            aria-disabled={index === count - 1}
            onClick={() => onMove(index + 1)}
          >
            <span aria-hidden="true">↓</span>
          </Button>
          {removable && (
            <Button
              variant="ghost"
              className="min-w-11 px-2"
              aria-label={`Remove ${text}`}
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
