import { describe, expect, it, vi } from 'vitest'
import { rotateMcpApiKey, parseApiKey } from './api-keys'

describe('MCP key rotation', () => {
  it('replaces only the owned active key using a compare-and-swap', async () => {
    const bind = vi.fn()
    const run = vi.fn().mockResolvedValue({ meta: { changes: 1 } })
    const first = vi.fn().mockResolvedValue({ key_hash: 'old-hash' })
    const db = { prepare: vi.fn((sql: string) => ({
      bind: (...args: unknown[]) => {
        bind(sql, ...args)
        return { first, run }
      },
    })) } as unknown as D1Database
    const token = await rotateMcpApiKey(db, 'user', 'key')
    expect(parseApiKey(token)).toBe(token)
    expect(bind.mock.calls[0]?.slice(1)).toEqual(['key', 'user'])
    expect(bind.mock.calls[1]?.slice(2)).toEqual(['key', 'user', 'old-hash'])
    expect(bind.mock.calls[1]?.[1]).not.toBe(token)
  })
  it('rejects missing keys and concurrent rotation', async () => {
    const missing = { prepare: () => ({ bind: () => ({ first: async () => null }) }) } as unknown as D1Database
    await expect(rotateMcpApiKey(missing, 'user', 'key')).rejects.toThrow()
    const conflict = { prepare: () => ({ bind: () => ({
      first: async () => ({ key_hash: 'old' }), run: async () => ({ meta: { changes: 0 } }),
    }) }) } as unknown as D1Database
    await expect(rotateMcpApiKey(conflict, 'user', 'key')).rejects.toThrow()
  })
})
