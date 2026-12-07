import { describe, expect, it, vi } from 'vitest'

vi.mock('@/app/lib/firebase/admin', () => ({ adminDb: {} }))

import { cacheDocId, CACHE_TTL_MS, isFresh, normalizeKeyword } from './research-cache'

describe('normalizeKeyword', () => {
  it('trims, lowercases and collapses whitespace', () => {
    expect(normalizeKeyword('  Dark   ROMANCE\tBooks ')).toBe('dark romance books')
  })
})

describe('cacheDocId', () => {
  it('builds kind:encoded-normalized id', () => {
    expect(cacheDocId('amazon-p1', ' Dark  Romance/x ')).toBe('amazon-p1:dark%20romance%2Fx')
    expect(cacheDocId('trends', 'A')).toBe('trends:a')
  })
  it('is identical for equivalent keywords', () => {
    expect(cacheDocId('trends', 'Foo  Bar')).toBe(cacheDocId('trends', 'foo bar '))
  })
})

describe('isFresh', () => {
  it('is fresh just under 24h and stale at 24h', () => {
    expect(isFresh(1000, 1000 + CACHE_TTL_MS - 1)).toBe(true)
    expect(isFresh(1000, 1000 + CACHE_TTL_MS)).toBe(false)
  })
})
