import { afterEach, describe, expect, it, vi } from 'vitest'
import { TIER_DISPLAY, TIER_LIMITS, getMonthKey } from './tiers'

afterEach(() => vi.useRealTimers())

describe('getMonthKey', () => {
  it('formats as YYYY-MM with zero padding', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-03-15T12:00:00Z'))
    expect(getMonthKey()).toBe('2026-03')
    vi.setSystemTime(new Date('2026-12-01T00:00:00Z'))
    expect(getMonthKey()).toBe('2026-12')
  })

  it('uses UTC at month boundaries', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-31T23:59:59Z'))
    expect(getMonthKey()).toBe('2026-01')
  })
})

describe('TIER_LIMITS', () => {
  const limitKeys = ['insights', 'outlines', 'sections', 'social', 'searches', 'unlimited']

  it('gives every tier every limit key', () => {
    for (const [tier, limits] of Object.entries(TIER_LIMITS)) {
      expect(Object.keys(limits).sort(), tier).toEqual([...limitKeys].sort())
    }
  })

  it('has display info for every tier', () => {
    expect(Object.keys(TIER_DISPLAY).sort()).toEqual(Object.keys(TIER_LIMITS).sort())
  })
})
