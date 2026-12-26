import { DEFAULT_SITE_SETTINGS, type SiteSettings } from '@shared/site-settings'
import { getMeta, setMeta } from '../db/metadata'
import { hasExpectedImageSignature } from './image'
import { ApiError } from './errors'

const KEY = 'setting:site_branding'

export async function getSiteSettings(db: D1Database): Promise<SiteSettings> {
  const raw = await getMeta(db, KEY)
  if (!raw) return { ...DEFAULT_SITE_SETTINGS }
  try { return { ...DEFAULT_SITE_SETTINGS, ...JSON.parse(raw) } }
  catch { return { ...DEFAULT_SITE_SETTINGS } }
}

export function validateSiteSettings(body: Record<string, unknown>): SiteSettings {
  const { name, description, keywords, noIndex, logo } = body
  const { shareFooter, shareShowBrand, shareLayout, shareAccent } = { ...DEFAULT_SITE_SETTINGS, ...body }
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 80 ||
      typeof description !== 'string' || description.length > 300 ||
      typeof keywords !== 'string' || keywords.length > 300 ||
      typeof noIndex !== 'boolean' || typeof logo !== 'string' ||
      typeof shareFooter !== 'string' || shareFooter.length > 500 ||
      typeof shareShowBrand !== 'boolean' || (shareLayout !== 'comfortable' && shareLayout !== 'wide') ||
      typeof shareAccent !== 'string' || (shareAccent !== '' && !/^#[0-9a-fA-F]{6}$/.test(shareAccent))) {
    throw ApiError.badRequest('Invalid site settings')
  }
  if (logo) {
    const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(logo)
    if (!match || logo.length > 180000) throw ApiError.badRequest('Invalid logo image')
    try {
      const bytes = Uint8Array.from(atob(match[2]!), c => c.charCodeAt(0))
      if (!hasExpectedImageSignature(bytes, match[1]!)) throw new Error()
    } catch { throw ApiError.badRequest('Invalid logo image') }
  }
  return { name: name.trim(), description: description.trim(), keywords: keywords.trim(), noIndex, logo,
    shareFooter: shareFooter.trim(), shareShowBrand, shareLayout, shareAccent }
}

export async function saveSiteSettings(db: D1Database, settings: SiteSettings) {
  await setMeta(db, KEY, JSON.stringify(settings))
}
