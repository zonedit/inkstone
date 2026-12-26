import { Hono } from 'hono'
import type { FolderShareInfo, PublicFolderTree } from '@shared/folder-share'
import type { AppBindings } from '../env'
import { requireAuth } from '../middleware/auth'
import { ApiError } from '../lib/errors'
import { isValidId, isValidSlug, newSlug } from '../lib/id'
import { SHARED_FOLDER_CTE, sharedFolderNote } from '../lib/folder-share'
import { getSiteSettings } from '../lib/site-settings'

export const folderShareManageRoutes = new Hono<AppBindings>()
export const folderSharePublicRoutes = new Hono<AppBindings>()
folderShareManageRoutes.use('*', requireAuth)

type Row = { slug: string; folder_id: string; created_at: number }
function info(row: Row, url: string): FolderShareInfo {
  return { slug: row.slug, folderId: row.folder_id, createdAt: row.created_at,
    url: new URL('/f/' + row.slug, url).href }
}

folderShareManageRoutes.get('/:id', async c => {
  const row = await c.env.DB.prepare(`SELECT s.slug, s.folder_id, s.created_at FROM folder_shares s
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
  await c.env.DB.prepare(`INSERT OR IGNORE INTO folder_shares (slug, folder_id, user_id, created_at)
    SELECT ?1, id, user_id, ?2 FROM folders WHERE id = ?3 AND user_id = ?4 AND deleted_at IS NULL`)
    .bind(newSlug(), Date.now(), id, user).run()
  const row = await c.env.DB.prepare('SELECT slug, folder_id, created_at FROM folder_shares WHERE folder_id = ?1 AND user_id = ?2')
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
  return c.json(tree, 200, { 'Cache-Control': 'no-store' })
})
folderSharePublicRoutes.get('/:slug/notes/:id', async c => {
  const slug = c.req.param('slug'), id = c.req.param('id')
  if (!isValidSlug(slug) || !isValidId(id)) throw ApiError.notFound('Note not found')
  const note = await sharedFolderNote(c.env.DB, slug, id)
  if (!note) throw ApiError.notFound('Note not found')
  return c.json({ title: note.title, content: note.content, createdAt: note.created_at, updatedAt: note.updated_at,
    author: { name: note.name, avatarUrl: note.avatar_url },
    site: { name: (await getSiteSettings(c.env.DB)).name }, share: { slug } }, 200, { 'Cache-Control': 'no-store' })
})
