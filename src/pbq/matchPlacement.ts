/**
 * Pure placement logic for the match renderer. Zone IDs are content slugs
 * (`[a-z0-9-]` only), so the pool's ID uses underscores and can't collide.
 */
import { own } from '../lib/content/schema'

export const POOL = '__pool__'

interface Shape {
  items: readonly { id: string }[]
  targets: readonly { id: string }[]
  allowMultiplePerTarget: boolean
}

/** Where an item sits: its target ID, or the pool when missing, malformed or on an unknown target. */
export function zoneOf(shape: Shape, placements: unknown, itemId: string): string {
  if (typeof placements !== 'object' || placements === null || Array.isArray(placements)) {
    return POOL
  }
  const v = own(placements as Record<string, unknown>, itemId)
  return typeof v === 'string' && shape.targets.some((t) => t.id === v) ? v : POOL
}

/**
 * The placements after dropping `itemId` on `zone` (a target ID or the pool).
 * Returns the same object when nothing changes. A full single-slot target
 * sends its occupant back to the pool. An unknown zone changes nothing.
 */
export function movePlacement(
  shape: Shape,
  placements: Record<string, string | null>,
  itemId: string,
  zone: string,
): Record<string, string | null> {
  if (!shape.items.some((i) => i.id === itemId)) return placements
  if (zone !== POOL && !shape.targets.some((t) => t.id === zone)) return placements
  if (zoneOf(shape, placements, itemId) === zone) return placements
  const next: Record<string, string | null> = { ...placements, [itemId]: null }
  if (zone !== POOL) {
    if (!shape.allowMultiplePerTarget) {
      for (const other of shape.items) {
        if (other.id !== itemId && zoneOf(shape, placements, other.id) === zone) {
          next[other.id] = null
        }
      }
    }
    next[itemId] = zone
  }
  return next
}

/** The placements after a drag ends: `overId` is the zone under the item, or null if dropped outside every zone (nothing changes). */
export function applyDrop(
  shape: Shape,
  placements: Record<string, string | null>,
  itemId: string,
  overId: string | null,
): Record<string, string | null> {
  return overId === null ? placements : movePlacement(shape, placements, itemId, overId)
}
