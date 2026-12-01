import { parseQuizPrefill, quizLink } from './prefill'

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
})
