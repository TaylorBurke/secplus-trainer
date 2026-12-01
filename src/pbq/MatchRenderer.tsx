/**
 * match renderer (#15): place items into target buckets.
 *
 * Three ways in, all editing the same `placements` response:
 * - pointer and touch drag (dnd-kit; a press-and-move or a short hold starts it, so scrolling still works);
 * - keyboard drag (dnd-kit KeyboardSensor: Space or Enter picks up, arrows move, Space drops, Esc cancels);
 * - tap an item to select it, then tap "Place here" on a target (or "Return to pool"). No dragging at all.
 *
 * Unplaced items, distractors included, live in the pool.
 */
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  closestCenter,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type Announcements,
  type DragEndEvent,
} from '@dnd-kit/core'
import { useId, useState, type ReactNode } from 'react'
import { Badge } from '../components/ui'
import { own } from '../lib/content/schema'
import type { PbqRendererProps } from './types'

const POOL = 'pool'

type Item = PbqRendererProps<'match'>['pbq']['payload']['items'][number]

export function MatchRenderer({
  pbq,
  response,
  onChange,
  disabled,
  score,
}: PbqRendererProps<'match'>) {
  const { items, targets, allowMultiplePerTarget } = pbq.payload
  const [selected, setSelected] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  const dndId = useId()

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 8 } }),
    useSensor(KeyboardSensor),
  )

  const targetIds = new Set(targets.map((t) => t.id))
  const itemLabel = new Map(items.map((i) => [i.id, i.label]))
  const zoneLabel = (id: string | number) =>
    id === POOL ? 'the item pool' : (targets.find((t) => t.id === id)?.label ?? String(id))
  const where = (itemId: string): string => {
    const v = own(response.placements, itemId)
    return typeof v === 'string' && targetIds.has(v) ? v : POOL
  }
  const verdict = new Map(score?.items.map((s) => [s.id, s.correct]))

  /** Move one item to a target or back to the pool; a full single-slot target sends its occupant back. */
  const place = (itemId: string, zone: string) => {
    if (disabled || where(itemId) === zone) return
    const next: Record<string, string | null> = { ...response.placements, [itemId]: null }
    if (zone !== POOL) {
      if (!allowMultiplePerTarget) {
        for (const other of items) {
          if (other.id !== itemId && where(other.id) === zone) next[other.id] = null
        }
      }
      next[itemId] = zone
    }
    onChange({ placements: next })
  }

  const onDragEnd = (e: DragEndEvent) => {
    setDragging(false)
    if (e.over) place(String(e.active.id), String(e.over.id))
  }

  const announcements: Announcements = {
    onDragStart: ({ active }) => `Picked up ${itemLabel.get(String(active.id))}.`,
    onDragOver: ({ active, over }) =>
      over ? `${itemLabel.get(String(active.id))} is over ${zoneLabel(over.id)}.` : undefined,
    onDragEnd: ({ active, over }) =>
      over
        ? `${itemLabel.get(String(active.id))} placed in ${zoneLabel(over.id)}.`
        : `${itemLabel.get(String(active.id))} was dropped outside a target.`,
    onDragCancel: ({ active }) => `Cancelled. ${itemLabel.get(String(active.id))} did not move.`,
  }

  const itemsIn = (zone: string) => items.filter((i) => where(i.id) === zone)
  const selectedItem = selected ? items.find((i) => i.id === selected) : undefined
  const selectedZone = selectedItem ? where(selectedItem.id) : undefined

  const chip = (item: Item) => (
    <Chip
      key={item.id}
      item={item}
      disabled={disabled}
      selected={selected === item.id}
      verdict={verdict.get(item.id)}
      inPool={where(item.id) === POOL}
      onSelect={() => setSelected((cur) => (cur === item.id ? null : item.id))}
    />
  )

  const placeSelected = (zone: string) => {
    if (!selected) return
    place(selected, zone)
    setSelected(null)
  }

  const poolItems = itemsIn(POOL)

  return (
    <DndContext
      id={dndId}
      sensors={sensors}
      collisionDetection={closestCenter}
      accessibility={{
        announcements,
        screenReaderInstructions: {
          draggable:
            'To pick up an item, press Space or Enter. Use the arrow keys to move it over a target, then press Space or Enter to drop it, or Escape to cancel.',
        },
      }}
      onDragStart={() => {
        setDragging(true)
        setSelected(null)
      }}
      onDragEnd={onDragEnd}
      onDragCancel={() => setDragging(false)}
    >
      <div className="flex flex-col gap-4">
        {!disabled && (
          <p className="text-sm text-text-muted">
            Drag each item onto a target, or tap an item and then tap a target.
            {allowMultiplePerTarget ? '' : ' Each target takes one item.'} Items that fit nowhere
            stay in the pool.
          </p>
        )}

        <Zone
          id={POOL}
          label="Pool"
          hint="Unplaced items"
          disabled={disabled}
          active={dragging}
          empty={poolItems.length === 0}
          action={
            selectedItem && selectedZone !== POOL ? (
              <PlaceButton
                label={`Return ${selectedItem.label} to the pool`}
                text="Return to pool"
                onClick={() => placeSelected(POOL)}
              />
            ) : null
          }
        >
          {poolItems.map(chip)}
        </Zone>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {targets.map((t) => {
            const inside = itemsIn(t.id)
            const full = !allowMultiplePerTarget && inside.length > 0
            return (
              <Zone
                key={t.id}
                id={t.id}
                label={t.label}
                disabled={disabled}
                active={dragging}
                empty={inside.length === 0}
                action={
                  selectedItem && selectedZone !== t.id ? (
                    <PlaceButton
                      label={`Place ${selectedItem.label} in ${t.label}`}
                      text={full ? 'Swap in here' : 'Place here'}
                      onClick={() => placeSelected(t.id)}
                    />
                  ) : null
                }
              >
                {inside.map(chip)}
              </Zone>
            )
          })}
        </div>
      </div>
    </DndContext>
  )
}

function Zone({
  id,
  label,
  hint,
  disabled,
  active,
  empty,
  action,
  children,
}: {
  id: string
  label: string
  hint?: string
  disabled: boolean
  active: boolean
  empty: boolean
  action: ReactNode
  children: ReactNode
}) {
  const { setNodeRef, isOver } = useDroppable({ id, disabled })
  return (
    <section
      ref={setNodeRef}
      aria-label={label}
      data-zone={id}
      className={`flex min-h-24 flex-col gap-2 rounded-lg border-2 border-dashed bg-surface p-3 ${
        isOver ? 'border-accent bg-surface-raised' : active ? 'border-text-muted' : 'border-border'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">
          {label}
          {hint && <span className="ml-2 font-normal text-text-muted">{hint}</span>}
        </h3>
        {action}
      </div>
      <div className="flex flex-wrap gap-2">{children}</div>
      {empty && (
        <p className="text-sm text-text-muted">{id === POOL ? 'Empty' : 'Nothing here yet'}</p>
      )}
    </section>
  )
}

function PlaceButton({
  label,
  text,
  onClick,
}: {
  label: string
  text: string
  onClick: () => void
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="min-h-11 rounded-md border border-accent px-3 text-sm font-semibold text-accent hover:bg-surface-raised"
    >
      {text}
    </button>
  )
}

function Chip({
  item,
  disabled,
  selected,
  verdict,
  inPool,
  onSelect,
}: {
  item: Item
  disabled: boolean
  selected: boolean
  verdict: boolean | undefined
  inPool: boolean
  onSelect: () => void
}) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: item.id,
    disabled,
  })
  const tone =
    verdict === undefined
      ? selected
        ? 'border-accent'
        : 'border-border'
      : verdict
        ? 'border-success'
        : 'border-danger'
  return (
    <div
      className="relative inline-flex items-center gap-2"
      style={
        transform
          ? { transform: `translate3d(${transform.x}px, ${transform.y}px, 0)`, zIndex: 10 }
          : undefined
      }
    >
      <button
        ref={setNodeRef}
        type="button"
        {...attributes}
        {...listeners}
        aria-pressed={disabled ? undefined : selected}
        onClick={disabled ? undefined : onSelect}
        // No `touch-action: none`, so a chip never blocks page scrolling; the touch sensor's hold delay starts drags.
        className={`min-h-11 select-none rounded-md border-2 bg-surface-raised px-3 text-sm font-medium text-text ${tone} ${
          disabled ? 'cursor-default' : 'cursor-grab'
        } ${isDragging ? 'opacity-80 shadow-lg' : ''}`}
      >
        {item.label}
      </button>
      {verdict !== undefined && (
        <Badge tone={verdict ? 'success' : 'danger'}>
          {verdict ? 'Correct' : inPool ? 'Incorrect (left out)' : 'Incorrect'}
        </Badge>
      )}
    </div>
  )
}
