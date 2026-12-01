/** Thrown by a store whose database connection has been closed. */
export class ProgressStoreClosedError extends Error {
  constructor() {
    super(
      'The progress store was closed, possibly because another tab updated the app. Reload the page.',
    )
    this.name = 'ProgressStoreClosedError'
  }
}

/** Opening the store would upgrade its schema, but another tab still holds the old one open. */
export class ProgressStoreBlockedError extends Error {
  constructor() {
    super(
      'Another tab is still using an older version of this app. Close the other tabs, then reload.',
    )
    this.name = 'ProgressStoreBlockedError'
  }
}

/** The saved data has a newer schema than this copy of the app understands. */
export class ProgressStoreOutdatedError extends Error {
  constructor() {
    super('Your progress was saved by a newer version of this app. Reload the page to update.')
    this.name = 'ProgressStoreOutdatedError'
  }
}

/** `saveFlag` with `onlyIfOpen` found the flag missing, resolved or deleted since the caller saw it. */
export class FlagChangedError extends RangeError {
  constructor(id: string) {
    super(`The flag on ${id} changed`)
    this.name = 'FlagChangedError'
  }
}
