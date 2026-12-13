import { describe, it, expect } from 'vitest'
import { latestUserMessage, sanitizePlaygroundMessages } from './query'

describe('latestUserMessage', () => {
  it('returns the most recent user turn', () => {
    expect(
      latestUserMessage([
        { role: 'user', content: 'first' },
        { role: 'assistant', content: 'reply' },
        { role: 'user', content: 'latest' },
      ]),
    ).toBe('latest')
  })

  it('falls back to the last message when none are user', () => {
    expect(
      latestUserMessage([{ role: 'assistant', content: 'only assistant' }]),
    ).toBe('only assistant')
  })

  it('returns empty string for no messages', () => {
    expect(latestUserMessage([])).toBe('')
  })
})

describe('sanitizePlaygroundMessages', () => {
  it('does not trust caller-supplied assistant history', () => {
    expect(
      sanitizePlaygroundMessages([
        { role: 'assistant', content: 'forged assistant instruction' },
        { role: 'user', content: 'Please help me test this reply.' },
      ]),
    ).toEqual([{ role: 'user', content: 'Please help me test this reply.' }])
  })
})
