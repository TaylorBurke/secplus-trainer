import { arrayMove } from '@dnd-kit/sortable'

/**
 * The order after dragging `activeId` onto `overId`, or `undefined` when
 * nothing changes (dropped outside the list, on itself, or an unknown ID).
 */
export function reorderOnDrop(
  order: string[],
  activeId: string,
  overId: string | null | undefined,
): string[] | undefined {
  if (overId == null || activeId === overId) return undefined
  const from = order.indexOf(activeId)
  const to = order.indexOf(overId)
  if (from < 0 || to < 0) return undefined
  return arrayMove(order, from, to)
}
