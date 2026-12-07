import { describe, expect, it } from 'vitest'
import { extractJson } from './anthropic-client'

describe('extractJson', () => {
  it('parses bare JSON', () => {
    expect(extractJson('{"a":1}')).toEqual({ a: 1 })
  })

  it('strips markdown code fences', () => {
    expect(extractJson('```json\n{"a":[1,2]}\n```')).toEqual({ a: [1, 2] })
  })

  it('ignores prose before and after the object', () => {
    expect(extractJson('Here you go: {"ok":true} Hope that helps!')).toEqual({ ok: true })
  })

  it('throws when no object is present', () => {
    expect(() => extractJson('no json here')).toThrow('Could not locate JSON object')
  })

  it('throws on malformed JSON', () => {
    expect(() => extractJson('{"a":}')).toThrow('Failed to parse JSON')
  })
})
