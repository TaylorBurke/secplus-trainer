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
  MouseSensor,
  TouchSensor,
  pointerWithin,
  rectIntersection,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type Announcements,
  type CollisionDetection,
  type DragEndEvent,
} from '@dnd-kit/core'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { Badge } from '../components/ui'
import { applyDrop, movePlacement, POOL, zoneOf } from './matchPlacement'
import type { PbqRendererProps } from './types'

/**
 * The zone under the pointer, so a drop in a gap between zones lands nowhere
 * (`over` is null). Keyboard drags have no pointer; they use rectangle overlap.
 */
const collide: CollisionDetection = (args) =>
  args.pointerCoordinates ? pointerWithin(args) : rectIntersection(args)

/** How long the click after a drag is ignored; the click follows within the same gesture. */
const SKIP_CLICK_MS = 300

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
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 8 } }),
    useSensor(KeyboardSensor),
  )

  const itemLabel = new Map(items.map((i) => [i.id, i.label]))
  const zoneLabel = (id: string | number) =>
    id === POOL ? 'the item pool' : (targets.find((t) => t.id === id)?.label ?? String(id))
  const where = (itemId: string): string => zoneOf(pbq.payload, response.placements, itemId)
  const verdict = new Map(score?.items.map((s) => [s.id, s.correct]))
  // A drag (keyboard ones especially) can be followed by a click on the chip,
  // which must not toggle selection: ignore clicks while a drag is active and
  // the one click after it ends. Any fresh press or key clears a stale flag
  // (a mouse drag released off the chip produces no click at all).
  const dragActive = useRef(false)
  const skipClick = useRef(false)
  const skipTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  /** Swallow the click that follows a drag, but only briefly: an assistive-tech click with no keydown must still work. */
  const armSkipClick = () => {
    skipClick.current = true
    clearTimeout(skipTimer.current)
    skipTimer.current = setTimeout(() => {
      skipClick.current = false
    }, SKIP_CLICK_MS)
  }
  useEffect(() => {
    const clear = () => {
      if (!dragActive.current) skipClick.current = false
    }
    // The click after a Space drop comes with the key's release, so let that click land first.
    const clearAfterKeyUp = () => {
      setTimeout(clear, 0)
    }
    const events = ['mousedown', 'touchstart', 'keydown'] as const
    for (const e of events) document.addEventListener(e, clear, true)
    document.addEventListener('keyup', clearAfterKeyUp, true)
    return () => {
      for (const e of events) document.removeEventListener(e, clear, true)
      document.removeEventListener('keyup', clearAfterKeyUp, true)
      clearTimeout(skipTimer.current)
    }
  }, [])

  // After a move the chip remounts in its new zone; put focus back on it (by item id).
  const focusAfter = useRef<string | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const id = focusAfter.current
    if (id === null) return
    focusAfter.current = null
    const chips = rootRef.current?.querySelectorAll<HTMLElement>('[data-item-id]') ?? []
    for (const c of chips) if (c.dataset.itemId === id) c.focus()
  }, [response.placements])

  // The latest placements, so two updates before a re-render both land.
  const latest = useRef(response.placements)
  useEffect(() => {
    latest.current = response.placements
  }, [response.placements])

  const commit = (
    change: (current: Record<string, string | null>) => Record<string, string | null>,
    focusId?: string,
  ) => {
    if (disabled) return
    const next = change(latest.current)
    if (next === latest.current) return
    latest.current = next
    if (focusId !== undefined) focusAfter.current = focusId
    onChange({ placements: next })
  }

  /** Move one item to a target or back to the pool; a full single-slot target sends its occupant back. */
  const place = (itemId: string, zone: string) =>
    commit((cur) => movePlacement(pbq.payload, cur, itemId, zone), itemId)

  const onDragEnd = (e: DragEndEvent) => {
    dragActive.current = false
    armSkipClick()
    setDragging(false)
    commit(
      (cur) => applyDrop(pbq.payload, cur, String(e.active.id), e.over ? String(e.over.id) : null),
      String(e.active.id),
    )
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
      onSelect={() => {
        if (dragActive.current) return
        if (skipClick.current) {
          skipClick.current = false
          return
        }
        setSelected((cur) => (cur === item.id ? null : item.id))
      }}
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
      collisionDetection={collide}
      accessibility={{
        announcements,
        screenReaderInstructions: {
          draggable:
            'To pick up an item, press Space or Enter. Use the arrow keys to move it over a target, then press Space or Enter to drop it, or Escape to cancel.',
        },
      }}
      onDragStart={() => {
        dragActive.current = true
        setDragging(true)
        setSelected(null)
      }}
      onDragEnd={onDragEnd}
      onDragCancel={() => {
        dragActive.current = false
        armSkipClick()
        setDragging(false)
      }}
    >
      <div ref={rootRef} className="flex flex-col gap-4">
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
        data-item-id={item.id}
        {...attributes}
        {...listeners}
        aria-pressed={disabled ? undefined : selected}
        onClick={disabled ? undefined : onSelect}
        // `touch-manipulation`, not `none`, so a chip never blocks page scrolling; the touch sensor's hold delay starts drags.
        className={`min-h-11 touch-manipulation select-none rounded-md border-2 bg-surface-raised px-3 text-sm font-medium text-text ${tone} ${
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
