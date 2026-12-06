import { describe, it, expect } from 'vitest'
import { GENERATION_LEASE_MS, isLeaseActive } from './lease'

describe('isLeaseActive', () => {
  const now = 1_000_000_000
  it('is active within the lease', () => {
    expect(isLeaseActive('generating', now - 1000, now)).toBe(true)
  })
  it('is expired at exactly 3 minutes', () => {
    expect(isLeaseActive('generating', now - GENERATION_LEASE_MS, now)).toBe(false)
    expect(isLeaseActive('generating', now - GENERATION_LEASE_MS + 1, now)).toBe(true)
  })
  it('is not active without a timestamp', () => {
    expect(isLeaseActive('generating', undefined, now)).toBe(false)
  })
  it('is not active for other statuses', () => {
    expect(isLeaseActive('review', now, now)).toBe(false)
  })
})
