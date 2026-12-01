/**
 * Quiz engine (#7): question selection, option shuffling, grading and the
 * session state machine. Pure functions with no React, DOM or store imports;
 * content and progress are passed in.
 *
 *   const session = buildSession({
 *     questions: content.questions,
 *     domains: content.objectives?.domains,
 *     progress: await store.list('questionProgress'),
 *     filter: { kind: 'weak' },
 *     length: 25,
 *   })
 */
export * from './accuracy'
export * from './grade'
export * from './present'
export * from './random'
export * from './select'
export * from './session'
