import type { MiddlewareHandler } from 'hono'
import type { AppBindings } from '../env'
import { extractTags } from '@shared/markdown-utils'
import { extractAttachmentIds } from '@shared/markdown-utils'
import { sharedFolderNote } from '../lib/folder-share'
import { isValidSlug } from '../lib/id'
import { getCookie } from 'hono/cookie'
import { shareAssetCookieName } from '../lib/share-asset-session'
import { NOTE_COLUMNS, toNoteSummary, toFolder, toTag, type NoteRow, type FolderRow, type TagRow } from '../db/rows'
import { ApiError } from '../lib/errors'
import { readJson, readFormDataWithinLimit, FORM_BODY_LIMITS, JSON_BODY_LIMITS } from '../lib/request'
import { fullSnapshot } from '../routes/sync'
import { parseQuery } from '../routes/search'
import { combinedPredicate, folderVisible, tagVisible, isRestricted, requestPolicies, requireNote, requireDestination, assertStableTags, requireResource, deleteEmptyResource, requireTagCreation } from './policy'

export const enforceWebAccess: MiddlewareHandler<AppBindings> = async (c, next) => {
  const userId = c.get('userId')
  if (!userId) return next()
  if (c.req.method === 'GET' && c.req.path.startsWith('/api/public/folders/')) return next()
  if (c.req.method === 'POST' && /^\/api\/public\/folders\/[A-Za-z0-9_-]+\/unlock$/.test(c.req.path)) return next()
  if (c.req.method === 'POST' && /^\/api\/public\/[a-zA-Z0-9_-]+$/.test(c.req.path)) return next()
  const publicFile = /^\/api\/files\/([a-z0-9]+)$/.exec(c.req.path)
  const folderSlug = c.req.query('folderShare')
  if (c.req.method === 'GET' && publicFile && isValidSlug(folderSlug)) {
    const attachment = await c.env.DB.prepare('SELECT note_id FROM attachments WHERE id = ?1')
      .bind(publicFile[1]).first<{ note_id: string | null }>()
    const note = attachment?.note_id ? await sharedFolderNote(c.env.DB, folderSlug, attachment.note_id,
      getCookie(c, shareAssetCookieName(folderSlug))) : null
    if (note && extractAttachmentIds(note.content).includes(publicFile[1]!)) return next()
  }
  const policies = await requestPolicies(c.env.DB, userId)
  c.set('accessPolicies', policies)
  if (!isRestricted(policies)) return next()
  const path = c.req.path.replace(/\/$/, '')
  const method = c.req.method
  const db = c.env.DB
  if (path.startsWith('/api/auth/') || path === '/api/health' || path === '/api/settings' ||
      path === '/api/mcp' || /^\/api\/mcp\/keys(?:\/[a-z0-9]+(?:\/(?:permissions|rotate))?)?$/.test(path)) return next()
  if (path === '/api/sync' && method === 'GET') {
    const after = c.req.query('after') ?? ''
    const bound = await db.prepare('SELECT MAX(seq) AS hi FROM changes WHERE user_id = ?1').bind(userId).first<{ hi: number | null }>()
    const hi = bound?.hi ?? 0
    const since = Number(c.req.query('since') ?? 0)
    if (!after && since > 0 && since === hi) return c.json({
      cursor: hi, full: false, hasMore: false, nextKey: null, facetsFull: false,
      settingsChanged: false, profileChanged: false, siteChanged: false,
      notes: [], folders: [], tags: [], deletions: [], serverTime: Date.now(),
    })
    const snapshot = after ? Math.min(Number(c.req.query('snapshot')) || 0, hi) : hi
    return c.json(await fullSnapshot(db, userId, snapshot, after, policies))
  }
  if (path === '/api/folders' && method === 'GET') {
    const { results } = await db.prepare('SELECT f.id, f.parent_id, f.name, f.icon, f.color, f.position, f.created_at, f.updated_at FROM folders f WHERE f.user_id = ?1 AND f.deleted_at IS NULL AND ' + folderVisible(policies))
      .bind(userId).all<FolderRow>()
    return c.json({ folders: results.map(toFolder) })
  }
  if (path === '/api/tags' && method === 'GET') {
    const { results } = await db.prepare('SELECT t.id, t.name, t.color, t.created_at FROM tags t WHERE t.user_id = ?1 AND ' + tagVisible(policies))
      .bind(userId).all<TagRow>()
    return c.json({ tags: results.map(toTag) })
  }
  if (path === '/api/search' && method === 'GET') {
    const query = parseQuery((c.req.query('q') ?? '').slice(0, 512))
    const binds: unknown[] = [userId]
    let where = 'n.user_id = ?1 AND ' + combinedPredicate(policies, 'read')
    where += query.trash ? ' AND n.deleted_at IS NOT NULL' : ' AND n.deleted_at IS NULL'
    for (const term of query.terms) {
      binds.push('%' + term.replace(/[\\%_]/g, '\\$&') + '%')
      where += ' AND (n.title LIKE ?' + binds.length + " ESCAPE '\\' OR n.content LIKE ?" + binds.length + " ESCAPE '\\')"
    }
    if (query.starred !== null) { binds.push(Number(query.starred)); where += ' AND n.is_starred = ?' + binds.length }
    if (query.archived !== null) { binds.push(Number(query.archived)); where += ' AND n.is_archived = ?' + binds.length }
    for (const tag of query.tags) {
      binds.push(tag)
      where += ' AND EXISTS (SELECT 1 FROM note_tags nt JOIN tags t ON t.id = nt.tag_id WHERE nt.note_id = n.id AND t.user_id = n.user_id AND t.name = ?' + binds.length + ' COLLATE NOCASE)'
    }
    if (query.folder) {
      binds.push(query.folder)
      where += ' AND n.folder_id IN (SELECT id FROM folders WHERE user_id = n.user_id AND (id = ?' + binds.length + ' OR name = ?' + binds.length + ' COLLATE NOCASE))'
    }
    binds.push(Math.min(100, Math.max(1, Number(c.req.query('limit')) || 40)))
    const { results } = await db.prepare('SELECT ' + NOTE_COLUMNS + ' FROM notes n WHERE ' + where + ' ORDER BY n.updated_at DESC LIMIT ?' + binds.length)
      .bind(...binds).all<NoteRow>()
    return c.json({ results: results.map(r => ({ note: toNoteSummary(r), snippet: r.excerpt, score: 1 })),
      mode: 'like', took: 0, query: { text: query.text, tags: query.tags, folder: query.folder, starred: query.starred, archived: query.archived } })
  }
  if (path === '/api/folders' && method === 'POST') {
    const body = await readClone(c.req.raw)
    if (typeof body.id === 'string') {
      const existing = await db.prepare('SELECT id FROM folders WHERE id = ?1 AND user_id = ?2').bind(body.id, userId).first()
      if (existing) await requireResource(db, userId, 'folder', body.id, policies, 'read')
    }
    await requireDestination(db, userId, typeof body.parentId === 'string' ? body.parentId : null, policies)
    return next()
  }
  if (path === '/api/tags' && method === 'POST') {
    requireTagCreation(policies)
    const body = await readClone(c.req.raw)
    if (typeof body.id === 'string') {
      const existing = await db.prepare('SELECT id FROM tags WHERE id = ?1 AND user_id = ?2').bind(body.id, userId).first()
      if (existing) await requireResource(db, userId, 'tag', body.id, policies, 'read')
    }
    return next()
  }
  const resource = path.match(/^\/api\/(folders|tags)\/([0-9a-z]+)$/)
  if (resource && (method === 'PATCH' || method === 'DELETE')) {
    const type = resource[1] === 'folders' ? 'folder' : 'tag'
    const id = resource[2]!
    await requireResource(db, userId, type, id, policies, method === 'PATCH' ? 'update' : 'delete')
    if (method === 'DELETE') return c.json(await deleteEmptyResource(db, userId, type, id))
    const body = await readClone(c.req.raw)
    if (type === 'folder' && ('parentId' in body || 'beforeId' in body) || type === 'tag' && 'name' in body)
      throw ApiError.forbidden('Moving folders or renaming tags requires unrestricted access')
    if (type === 'tag') {
      await next()
      if (c.res.ok) {
        const result = await c.res.clone().json() as Record<string, unknown>
        delete result.noteCount
        c.res = c.json(result)
      }
      return
    }
    return next()
  }
  const file = path.match(/^\/api\/files\/([0-9a-z]+)$/)
  if (file && method === 'GET') {
    const attachment = await db.prepare('SELECT note_id FROM attachments WHERE id = ?1 AND user_id = ?2')
      .bind(file[1], userId).first<{ note_id: string | null }>()
    if (!attachment?.note_id) throw ApiError.notFound('Attachment not found')
    await requireNote(db, userId, attachment.note_id, policies, 'read')
    return next()
  }
  if (path === '/api/files' && method === 'POST') {
    const clone = c.req.raw.clone()
    const form = await readFormDataWithinLimit({ raw: clone }, FORM_BODY_LIMITS.attachment)
    const noteId = form.get('noteId')
    if (typeof noteId !== 'string') throw ApiError.forbidden('An associated note is required')
    await requireNote(db, userId, noteId, policies, 'read')
    await requireNote(db, userId, noteId, policies, 'update')
    return next()
  }
  if (path === '/api/notes' && method === 'GET') return next()
  if (path === '/api/notes' && method === 'POST') {
    const body = await readClone(c.req.raw)
    if (typeof body.id === 'string') {
      const existing = await db.prepare('SELECT id FROM notes WHERE id = ?1 AND user_id = ?2').bind(body.id, userId).first()
      if (existing) await requireNote(db, userId, body.id, policies, 'read')
    }
    if (typeof body.content === 'string' && extractTags(body.content).length) throw ApiError.forbidden('Creating tagged notes requires unrestricted access')
    await requireDestination(db, userId, typeof body.folderId === 'string' ? body.folderId : null, policies)
    return next()
  }
  const match = path.match(/^\/api\/notes\/([0-9a-z]+)(?:\/(restore|versions)(?:\/([0-9a-z]+))?)?$/)
  if (match) {
    const id = match[1]!, suffix = match[2]
    if (method === 'GET' && (!suffix || suffix === 'versions')) {
      await requireNote(db, userId, id, policies, 'read')
      return next()
    }
    if ((method === 'PATCH' && !suffix) || (method === 'POST' && suffix === 'restore' && !match[3])) {
      await requireNote(db, userId, id, policies, 'read')
      await requireNote(db, userId, id, policies, 'update')
      if (!suffix) {
        const body = await readClone(c.req.raw)
        if (typeof body.content === 'string') await assertStableTags(db, userId, id, body.content, policies)
        if ('folderId' in body) await requireDestination(db, userId, typeof body.folderId === 'string' ? body.folderId : null, policies)
      }
      return next()
    }
    if (method === 'DELETE' && !suffix) {
      await requireNote(db, userId, id, policies, 'read')
      await requireNote(db, userId, id, policies, 'delete')
      return next()
    }
  }
  throw ApiError.forbidden('This operation requires unrestricted access')
}

async function readClone(raw: Request): Promise<Record<string, unknown>> {
  const clone = raw.clone()
  return readJson({ req: { raw: clone, header: name => clone.headers.get(name) ?? undefined,
    json: () => clone.json(), text: () => clone.text() } }, JSON_BODY_LIMITS.note)
}
