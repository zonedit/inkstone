import { Hono } from 'hono'
import { getCookie, setCookie } from 'hono/cookie'
import { LIMITS } from '@shared/constants'
import type { FolderShareInfo, FolderShareListItem, PublicFolderTree } from '@shared/folder-share'
import type { AppBindings } from '../env'
import { requireAuth } from '../middleware/auth'
import { ApiError } from '../lib/errors'
import { isValidId, isValidSlug, newSlug } from '../lib/id'
import { folderShareAccess, SHARED_FOLDER_CTE, sharedFolderNote } from '../lib/folder-share'
import { getSiteSettings } from '../lib/site-settings'
import { readOptionalJson, JSON_BODY_LIMITS, requestClientIp } from '../lib/request'
import { hashPassword, verifyPassword } from '../lib/password'
import { createShareAssetSession, shareAssetCookieName } from '../lib/share-asset-session'
import { assertNotLocked, clearLoginFailures, consumeAttemptBudget, recordLoginFailure, ThrottleError } from '../lib/throttle'

export const folderShareManageRoutes = new Hono<AppBindings>()
export const folderSharePublicRoutes = new Hono<AppBindings>()
folderShareManageRoutes.use('*', requireAuth)

type Row = { views: number; slug: string; folder_id: string; created_at: number; password_hash: string | null; expires_at: number | null }
function info(row: Row, url: string): FolderShareInfo {
  return { views: row.views, slug: row.slug, folderId: row.folder_id, createdAt: row.created_at,
    hasPassword: Boolean(row.password_hash), expiresAt: row.expires_at,
    url: new URL('/f/' + row.slug, url).href }
}

folderShareManageRoutes.get('/', async c => {
  const { results } = await c.env.DB.prepare(`SELECT s.views, s.slug, s.folder_id, s.created_at, s.password_hash,
    s.expires_at, f.name FROM folder_shares s JOIN folders f ON f.id = s.folder_id AND f.user_id = s.user_id
    WHERE s.user_id = ?1 AND f.deleted_at IS NULL ORDER BY s.created_at DESC`)
    .bind(c.get('userId')).all<Row & { name: string }>()
  const shares: FolderShareListItem[] = results.map(row => ({ ...info(row, c.req.url), folderName: row.name }))
  return c.json({ shares })
})

folderShareManageRoutes.get('/:id', async c => {
  const row = await c.env.DB.prepare(`SELECT s.views, s.slug, s.folder_id, s.created_at, s.password_hash, s.expires_at FROM folder_shares s
    JOIN folders f ON f.id = s.folder_id AND f.user_id = s.user_id
    WHERE s.folder_id = ?1 AND s.user_id = ?2 AND f.deleted_at IS NULL`)
    .bind(c.req.param('id'), c.get('userId')).first<Row>()
  return c.json({ share: row ? info(row, c.req.url) : null })
})
folderShareManageRoutes.post('/:id', async c => {
  const id = c.req.param('id'), user = c.get('userId')
  if (!isValidId(id)) throw ApiError.notFound('Folder not found')
  const folder = await c.env.DB.prepare('SELECT id FROM folders WHERE id = ?1 AND user_id = ?2 AND deleted_at IS NULL')
    .bind(id, user).first()
  if (!folder) throw ApiError.notFound('Folder not found')
  const body = await readOptionalJson<{ password?: string | null; expiresIn?: number | null }>(c, JSON_BODY_LIMITS.small, {})
  if (body.password !== undefined && body.password !== null && typeof body.password !== 'string')
    throw ApiError.badRequest('Invalid password')
  if (typeof body.password === 'string' && body.password.length > 0 &&
      (body.password.length < 4 || body.password.length > LIMITS.passwordMaxLength))
    throw ApiError.badRequest('Passcode must be 4 to ' + LIMITS.passwordMaxLength + ' characters')
  if (body.expiresIn !== undefined && body.expiresIn !== null &&
      (typeof body.expiresIn !== 'number' || !Number.isFinite(body.expiresIn) || body.expiresIn < 0 ||
       body.expiresIn > 365 * 86400000))
    throw ApiError.badRequest('Invalid expiration')
  const passwordHash = typeof body.password === 'string' && body.password ? await hashPassword(body.password) : null
  const expiresAt = body.expiresIn ? Date.now() + Math.floor(body.expiresIn) : null
  await c.env.DB.prepare(`INSERT INTO folder_shares (slug, folder_id, user_id, created_at, password_hash, expires_at)
    SELECT ?1, id, user_id, ?2, ?5, ?6 FROM folders WHERE id = ?3 AND user_id = ?4 AND deleted_at IS NULL
    ON CONFLICT(folder_id) DO UPDATE SET
      password_hash = CASE WHEN ?7 = 1 THEN excluded.password_hash ELSE folder_shares.password_hash END,
      expires_at = CASE WHEN ?8 = 1 THEN excluded.expires_at ELSE folder_shares.expires_at END
    WHERE folder_shares.user_id = excluded.user_id`)
    .bind(newSlug(), Date.now(), id, user, passwordHash, expiresAt,
      body.password === null || Boolean(body.password) ? 1 : 0, body.expiresIn !== undefined ? 1 : 0).run()
  const row = await c.env.DB.prepare('SELECT views, slug, folder_id, created_at, password_hash, expires_at FROM folder_shares WHERE folder_id = ?1 AND user_id = ?2')
    .bind(id, user).first<Row>()
  if (!row) throw ApiError.conflict('Folder share changed')
  return c.json({ share: info(row, c.req.url) })
})
folderShareManageRoutes.delete('/:id', async c => {
  await c.env.DB.prepare('DELETE FROM folder_shares WHERE folder_id = ?1 AND user_id = ?2')
    .bind(c.req.param('id'), c.get('userId')).run()
  return c.json({ ok: true })
})

folderSharePublicRoutes.get('/:slug', async c => {
  const slug = c.req.param('slug')
  if (!isValidSlug(slug)) throw ApiError.notFound('Share not found')
  const access = await folderShareAccess(c.env.DB, slug, getCookie(c, shareAssetCookieName(slug)))
  if (access === 'unavailable') throw ApiError.notFound('Share not found or expired')
  if (access === 'locked') return c.json({ error: { code: 'password_required', message: 'An access password is required' } }, 401)
  const root = await c.env.DB.prepare(`SELECT f.id, f.name FROM folder_shares s
    JOIN folders f ON f.id = s.folder_id AND f.user_id = s.user_id
    WHERE s.slug = ?1 AND f.deleted_at IS NULL`).bind(slug).first<{ id: string; name: string }>()
  if (!root) throw ApiError.notFound('Share not found')
  const [folders, notes, site] = await Promise.all([
    c.env.DB.prepare(`${SHARED_FOLDER_CTE}
      SELECT f.id, f.parent_id, f.name FROM folders f JOIN shared_folders s ON s.id = f.id
      ORDER BY f.position, f.name LIMIT 5001`).bind(slug).all<{ id: string; parent_id: string | null; name: string }>(),
    c.env.DB.prepare(`${SHARED_FOLDER_CTE}
      SELECT n.id, n.folder_id, n.title FROM notes n JOIN shared_folders f ON f.id = n.folder_id
      JOIN folder_shares s ON s.slug = ?1 AND s.user_id = n.user_id
      WHERE n.deleted_at IS NULL ORDER BY n.position, n.title LIMIT 5001`)
      .bind(slug).all<{ id: string; folder_id: string; title: string }>(),
    getSiteSettings(c.env.DB),
  ])
  if (folders.results.length > 5000 || notes.results.length > 5000) throw ApiError.conflict('Shared folder is too large')
  const tree: PublicFolderTree = { name: root.name, rootId: root.id, siteName: site.name,
    folders: folders.results.map(f => ({ id: f.id, parentId: f.id === root.id ? null : f.parent_id, name: f.name })),
    notes: notes.results.map(n => ({ id: n.id, folderId: n.folder_id, title: n.title })) }
  c.executionCtx.waitUntil(
    c.env.DB.prepare('UPDATE folder_shares SET views = views + 1 WHERE slug = ?1').bind(slug).run().catch(() => {}),
  )
  return c.json(tree, 200, { 'Cache-Control': 'no-store' })
})
folderSharePublicRoutes.get('/:slug/notes/:id', async c => {
  const slug = c.req.param('slug'), id = c.req.param('id')
  if (!isValidSlug(slug) || !isValidId(id)) throw ApiError.notFound('Note not found')
  const note = await sharedFolderNote(c.env.DB, slug, id, getCookie(c, shareAssetCookieName(slug)))
  if (!note) throw ApiError.notFound('Note not found')
  return c.json({ title: note.title, content: note.content, createdAt: note.created_at, updatedAt: note.updated_at,
    author: { name: note.name, avatarUrl: note.avatar_url },
    site: { name: (await getSiteSettings(c.env.DB)).name }, share: { slug } }, 200, { 'Cache-Control': 'no-store' })
})

folderSharePublicRoutes.post('/:slug/unlock', async c => {
  const slug = c.req.param('slug')
  if (!isValidSlug(slug)) throw ApiError.notFound('Share not found')
  const body = await readOptionalJson<{ password?: string }>(c, JSON_BODY_LIMITS.small, {})
  const share = await c.env.DB.prepare(`SELECT s.password_hash, s.expires_at FROM folder_shares s
    JOIN folders f ON f.id = s.folder_id AND f.user_id = s.user_id
    WHERE s.slug = ?1 AND f.deleted_at IS NULL`).bind(slug)
    .first<{ password_hash: string | null; expires_at: number | null }>()
  if (!share || (share.expires_at !== null && share.expires_at <= Date.now())) throw ApiError.notFound('Share not found or expired')
  if (!share.password_hash) return c.json({ ok: true })
  const password = typeof body.password === 'string' ? body.password.slice(0, LIMITS.passwordMaxLength) : ''
  const keys = [`folder-share:${slug}:ip:${requestClientIp(c)}`, { key: `folder-share:${slug}`, freeFails: 40 }]
  const work = [
    { key: `folder-share-work:${slug}:${requestClientIp(c)}`, maxAttempts: 8, windowMs: 600000 },
    { key: `folder-share-work:${slug}`, maxAttempts: 60, windowMs: 600000 },
  ]
  try {
    await consumeAttemptBudget(c.env.DB, work)
    await assertNotLocked(c.env.DB, keys)
  } catch (error) {
    if (error instanceof ThrottleError) throw new ApiError(429, 'too_many_attempts', 'Too many attempts', { retryAfter: error.retryAfterSec })
    throw error
  }
  if (!password || !await verifyPassword(password, share.password_hash)) {
    await recordLoginFailure(c.env.DB, keys)
    return c.json({ error: { code: 'password_invalid', message: 'Incorrect passcode' } }, 401)
  }
  await clearLoginFailures(c.env.DB, [...keys, ...work.map(k => k.key)])
  const expiresAt = Math.min(share.expires_at ?? Number.MAX_SAFE_INTEGER, Date.now() + 12 * 3600000)
  const token = await createShareAssetSession(c.env.DB, slug, share.password_hash, expiresAt)
  setCookie(c, shareAssetCookieName(slug), token, { path: '/api/', httpOnly: true, sameSite: 'Strict',
    maxAge: Math.max(1, Math.floor((expiresAt - Date.now()) / 1000)), secure: new URL(c.req.url).protocol === 'https:' })
  return c.json({ ok: true }, 200, { 'Cache-Control': 'no-store' })
})
