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
      { loginIntro: 'x'.repeat(501) }, { loginBackground: 'image', loginImage: '' },
      { loginColor: 'red' }, { loginImage: 'data:image/svg+xml;base64,PHN2Zz4=' },
    ]) expect(() => validateSiteSettings({ ...DEFAULT_SITE_SETTINGS, ...patch })).toThrow()
  })
  it('preserves custom and hidden login text', () => {
    const settings = validateSiteSettings({ ...DEFAULT_SITE_SETTINGS, loginIntro: 'Welcome', loginCaption: '' })
    expect(settings.loginIntro).toBe('Welcome')
    expect(settings.loginCaption).toBe('')
    expect(settings.loginFooter).toBeNull()
  })
})
