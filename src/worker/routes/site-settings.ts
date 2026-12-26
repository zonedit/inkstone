import { Hono } from 'hono'
import type { AppBindings } from '../env'
import { requireAuth } from '../middleware/auth'
import { ApiError } from '../lib/errors'
import { readJson, JSON_BODY_LIMITS } from '../lib/request'
import { requireCurrentPassword } from '../lib/reauth'
import { getSiteSettings, saveSiteSettings, validateSiteSettings } from '../lib/site-settings'

export const siteSettingsRoutes = new Hono<AppBindings>()
siteSettingsRoutes.use('*', requireAuth)
siteSettingsRoutes.get('/', async c => {
  if (c.get('user').role !== 'owner') throw ApiError.forbidden('Only the owner can change this setting')
  return c.json(await getSiteSettings(c.env.DB))
})
siteSettingsRoutes.put('/', async c => {
  const user = c.get('user')
  if (user.role !== 'owner') throw ApiError.forbidden('Only the owner can change this setting')
  const body = await readJson<{ settings: Record<string, unknown>; password?: string }>(c, JSON_BODY_LIMITS.profile)
  if (!body.settings || typeof body.settings !== 'object') throw ApiError.badRequest('Invalid site settings')
  const settings = validateSiteSettings(body.settings)
  await requireCurrentPassword(c.env.DB, user.id, body.password)
  await saveSiteSettings(c.env.DB, settings)
  return c.json(settings)
})
