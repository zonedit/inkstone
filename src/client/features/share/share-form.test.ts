import { describe, expect, it } from 'vitest'
import { resolveShareExpiry } from './share-form'

describe('shared expiration options', () => {
  it('preserves existing expiration or selects a preset', () => {
    expect(resolveShareExpiry('current', '')).toBeUndefined()
    expect(resolveShareExpiry('0', '')).toBeNull()
    expect(resolveShareExpiry('86400000', '')).toBe(86400000)
  })
  it('validates custom dates', () => {
    const now = new Date('2026-01-01T00:00:00Z').getTime()
    expect(resolveShareExpiry('custom', '2026-01-02T00:00:00Z', now)).toBe(86400000)
    expect(() => resolveShareExpiry('custom', '', now)).toThrow()
    expect(() => resolveShareExpiry('custom', '2025-01-01T00:00:00Z', now)).toThrow()
    expect(() => resolveShareExpiry('custom', '2028-01-01T00:00:00Z', now)).toThrow()
  })
})
