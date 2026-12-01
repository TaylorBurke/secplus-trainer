import { makeBank } from '../lib/quiz/testing'
import { parseQuizPrefill, quizLink, validatePrefill, type QuizPrefill } from './prefill'

const parse = (q: string) => parseQuizPrefill(new URLSearchParams(q))

describe('parseQuizPrefill', () => {
  it('reads each mode', () => {
    expect(parse('mode=weak&n=25&start=1')).toEqual({
      filter: { kind: 'weak' },
      length: 25,
      start: true,
    })
    expect(parse('mode=objective&objective=2.4')?.filter).toEqual({
      kind: 'objective',
      objective: '2.4',
    })
    expect(parse('mode=domain&domain=3')?.filter).toEqual({ kind: 'domain', domain: '3' })
  })
  it('treats a bare objective as objective mode', () => {
    expect(parse('objective=2.4')).toEqual({
      filter: { kind: 'objective', objective: '2.4' },
      length: 10,
      start: false,
    })
  })
  it('falls back to 10 questions and no auto-start', () => {
    expect(parse('mode=all&n=7')).toEqual({ filter: { kind: 'all' }, length: 10, start: false })
  })
  it('ignores unusable links', () => {
    expect(parse('')).toBeUndefined()
    expect(parse('mode=objective')).toBeUndefined()
    expect(parse('mode=bogus')).toBeUndefined()
  })
  it('round-trips through quizLink', () => {
    const url = quizLink({ kind: 'objective', objective: '2.4' }, 25)
    expect(parse(url.split('?')[1])).toEqual({
      filter: { kind: 'objective', objective: '2.4' },
      length: 25,
      start: true,
    })
  })
  it('ignores mode=domain without a domain', () => {
    expect(parse('mode=domain')).toBeUndefined()
  })
})

describe('quizLink', () => {
  it('leaves out start when asked', () => {
    expect(quizLink({ kind: 'weak' }, 25, false)).toBe('/quiz?mode=weak&n=25')
  })
  it('has no link for an explicit question list', () => {
    expect(quizLink({ kind: 'questions', ids: ['a'] })).toBe('/quiz')
  })
  it('carries a domain', () => {
    expect(quizLink({ kind: 'domain', domain: '3' })).toBe(
      '/quiz?mode=domain&domain=3&n=10&start=1',
    )
  })
})

describe('validatePrefill', () => {
  const questions = makeBank({ '1.1': 1, '2.1': 1 })
  const make = (filter: QuizPrefill['filter']): QuizPrefill => ({ filter, length: 10, start: true })
  it('keeps a domain or objective that has questions', () => {
    expect(validatePrefill(make({ kind: 'domain', domain: '2' }), questions)).toBeDefined()
    expect(validatePrefill(make({ kind: 'objective', objective: '1.1' }), questions)).toBeDefined()
    expect(validatePrefill(make({ kind: 'weak' }), questions)).toBeDefined()
  })
  it('drops one without questions, and passes undefined through', () => {
    expect(validatePrefill(make({ kind: 'domain', domain: '5' }), questions)).toBeUndefined()
    expect(
      validatePrefill(make({ kind: 'objective', objective: '9.9' }), questions),
    ).toBeUndefined()
    expect(validatePrefill(undefined, questions)).toBeUndefined()
  })
})
