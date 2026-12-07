import { describe, expect, it } from 'vitest'
import { isIndieBook } from './indie'

describe('isIndieBook', () => {
  it('flags "Independently published" regardless of author', () => {
    expect(isIndieBook('Independently Published', 'Jane Doe')).toBe(true)
    expect(isIndieBook('independently published', '')).toBe(true)
  })

  it('flags publisher that matches the author name', () => {
    expect(isIndieBook('Jane Doe', 'Jane Doe')).toBe(true)
    expect(isIndieBook('Jane Doe Publishing', 'Jane Doe')).toBe(true)
    expect(isIndieBook('Doe Press Group', 'Jane Doe')).toBe(false)
    expect(isIndieBook('Smith Ventures LLC', 'Alice Smith')).toBe(true)
  })

  it('does not flag traditional publishers', () => {
    expect(isIndieBook('Penguin Random House', 'Jane Doe')).toBe(false)
  })

  it('returns false for missing or non-string values', () => {
    expect(isIndieBook(undefined, 'Jane Doe')).toBe(false)
    expect(isIndieBook('Penguin', null)).toBe(false)
    expect(isIndieBook(42, 42)).toBe(false)
  })
})
