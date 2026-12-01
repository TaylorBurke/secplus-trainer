import { formatInterval } from '../../lib/cards'

/** "Next review is due in 3d." or a note that nothing is scheduled. */
export function nextLine(nextDue: number | undefined, at: number): string {
  return nextDue === undefined
    ? 'No other reviews are scheduled yet.'
    : `Next review is due in ${formatInterval(nextDue - at)}.`
}

/**
 * Why there is nothing to study: the daily new-card limit hides unseen cards
 * (`unseen` > 0), or there really is nothing.
 */
export function emptyState(
  unseen: number,
  nextDue: number | undefined,
  at: number,
  nothingTitle: string,
  nothingText: string,
): { title: string; description: string } {
  if (unseen > 0) {
    return {
      title: 'New-card limit reached for today',
      description: `${unseen} unseen ${unseen === 1 ? 'card remains' : 'cards remain'}; they will be offered tomorrow. ${nextLine(nextDue, at)}`,
    }
  }
  return {
    title: nothingTitle,
    description: nextDue === undefined ? nothingText : nextLine(nextDue, at),
  }
}
