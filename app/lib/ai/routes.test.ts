import { describe, it, expect } from 'vitest'
import { ROUTES, WRITERS, DEFAULT_WRITER, isWriterId, writerRoute } from './routes'

describe('routes', () => {
  it('matches the routing chart', () => {
    expect(ROUTES['section.plan'].model).toBe('claude-sonnet-5-5')
    expect(ROUTES['section.summarize'].model).toBe('claude-haiku-5-5')
    expect(ROUTES['social.generate'].model).toBe('gpt-6-luna')
    expect(ROUTES['market.analyze'].model).toBe('gpt-6.1-terra')
  })
})

describe('writerRoute', () => {
  it('defaults to Claude Sonnet', () => {
    expect(DEFAULT_WRITER).toBe('claude-sonnet-5-5')
    expect(writerRoute(undefined)).toBe(WRITERS['claude-sonnet-5-5'])
  })
  it('uses the manuscript writer when it is registered', () => {
    expect(writerRoute('gpt-6.2-sol')).toEqual({ provider: 'openai', model: 'gpt-6.2-sol' })
  })
  it('falls back to the default for unknown or inherited names', () => {
    expect(writerRoute('gpt-4o')).toBe(WRITERS['claude-sonnet-5-5'])
    expect(writerRoute('toString')).toBe(WRITERS['claude-sonnet-5-5'])
    expect(isWriterId('constructor')).toBe(false)
  })
})
