import { describe, expect, it } from 'vitest'
import { DEFAULT_SITE_SETTINGS } from '@shared/site-settings'
import { validateSiteSettings } from './site-settings'

describe('site settings validation', () => {
  it('normalizes text and accepts the defaults', () => {
    expect(validateSiteSettings({ ...DEFAULT_SITE_SETTINGS, name: '  Notes  ' }).name).toBe('Notes')
  })
  it('rejects invalid fields and executable image formats', () => {
    for (const patch of [
      { name: '' }, { name: 'x'.repeat(81) }, { description: 'x'.repeat(301) },
      { noIndex: 'true' }, { logo: 'data:image/svg+xml;base64,PHN2Zz4=' },
      { logo: 'data:image/png;base64,AAAA' }, { logo: 'https://example.com/logo.png' },
    ]) expect(() => validateSiteSettings({ ...DEFAULT_SITE_SETTINGS, ...patch })).toThrow()
  })
})
