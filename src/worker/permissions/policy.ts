import { z } from 'zod'
import { ApiError } from '../lib/errors'

export const actionSchema = z.enum(['read', 'create', 'update', 'delete'])
export type Action = z.infer<typeof actionSchema>
const ruleSchema = z.object({
  type: z.enum(['folder', 'note', 'tag', 'root', 'tag_collection']),
  id: z.string().max(64).optional(),
  descendants: z.boolean().optional(),
  actions: z.array(actionSchema).min(1).max(4),
}).superRefine((r, ctx) => {
  if (!r.actions.includes('read')) ctx.addIssue({ code: 'custom', message: 'Rules must include read' })
  if (r.type === 'tag_collection' && r.actions.some(a => a === 'update' || a === 'delete')) ctx.addIssue({ code: 'custom', message: 'Tag collection supports read and create only' })
  if (r.type !== 'root' && r.type !== 'tag_collection' && !/^[0-9a-hjkmnp-tv-z]{26}$/.test(r.id ?? ''))
    ctx.addIssue({ code: 'custom', message: 'A valid resource id is required' })
})
export const policySchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('all') }),
  z.object({ mode: z.literal('rules'), rules: z.array(ruleSchema).max(100) }),
])
export type Policy = z.infer<typeof policySchema>
export const ALL: Policy = { mode: 'all' }
export const NONE: Policy = { mode: 'rules', rules: [] }

export function parsePolicy(value: string): Policy {
  try { return policySchema.parse(JSON.parse(value)) } catch { return NONE }
}

export async function accountAccess(db: D1Database, userId: string) {
  const row = await db.prepare('SELECT disabled, policy, version, auth_epoch FROM account_access WHERE user_id = ?1')
    .bind(userId).first<{ disabled: number; policy: string; version: number; auth_epoch: number }>()
  return row ? { disabled: !!row.disabled, policy: parsePolicy(row.policy), version: row.version, epoch: row.auth_epoch }
    : { disabled: false, policy: ALL, version: 0, epoch: 0 }
}

export async function keyPolicy(db: D1Database, keyId: string): Promise<Policy> {
  const row = await db.prepare('SELECT policy FROM mcp_key_access WHERE key_id = ?1')
    .bind(keyId).first<{ policy: string }>()
  return row ? parsePolicy(row.policy) : NONE
}

const literal = (s: string) => "'" + s.replace(/'/g, "''") + "'"

export function notePredicate(policy: Policy, action: Action, alias = 'n'): string {
  if (policy.mode === 'all') return '1'
  const terms: string[] = []
  for (const rule of policy.rules) {
    if (!rule.actions.includes(action)) continue
    const id = literal(rule.id ?? '')
    if (rule.type === 'note') terms.push(alias + '.id = ' + id)
    if (rule.type === 'root') terms.push(alias + '.folder_id IS NULL')
    if (rule.type === 'folder') {
      const folders = rule.descendants
        ? 'WITH RECURSIVE tree(id) AS (SELECT id FROM folders WHERE id = ' + id +
          ' AND user_id = ' + alias + '.user_id AND deleted_at IS NULL UNION SELECT f.id FROM folders f JOIN tree t ON f.parent_id = t.id WHERE f.user_id = ' + alias + '.user_id AND f.deleted_at IS NULL) SELECT id FROM tree'
        : 'SELECT id FROM folders WHERE id = ' + id + ' AND user_id = ' + alias + '.user_id AND deleted_at IS NULL'
      terms.push(alias + '.folder_id IN (' + folders + ')')
    }
    if (rule.type === 'tag') terms.push('EXISTS (SELECT 1 FROM note_tags nt JOIN tags t ON t.id = nt.tag_id WHERE nt.note_id = ' +
      alias + '.id AND t.user_id = ' + alias + '.user_id AND t.id = ' + id + ')')
  }
  return terms.length ? '(' + terms.join(' OR ') + ')' : '0'
}

export function combinedPredicate(policies: Policy[], action: Action, alias = 'n') {
  return policies.map(p => '(' + notePredicate(p, action, alias) + ')').join(' AND ') || '1'
}

export async function requireNote(db: D1Database, userId: string, id: string, policies: Policy[], action: Action) {
  const row = await db.prepare('SELECT n.id FROM notes n WHERE n.user_id = ?1 AND n.id = ?2 AND ' +
    combinedPredicate(policies, action)).bind(userId, id).first()
  if (!row) throw ApiError.notFound('Note not found or access denied')
}

export function requireActive(disabled: boolean) {
  if (disabled) throw ApiError.forbidden('Account disabled')
}

export function isRestricted(policies: Policy[]) {
  return policies.some(p => p.mode !== 'all')
}

export async function validatePolicyOwnership(db: D1Database, userId: string, policy: Policy) {
  if (policy.mode === 'all') return
  for (const rule of policy.rules) {
    if (rule.type === 'root' || rule.type === 'tag_collection') continue
    const table = { folder: 'folders', note: 'notes', tag: 'tags' }[rule.type]
    const found = await db.prepare('SELECT id FROM ' + table + ' WHERE id = ?1 AND user_id = ?2')
      .bind(rule.id, userId).first()
    if (!found) throw ApiError.badRequest('Resource does not belong to this account')
  }
}

export async function requestPolicies(db: D1Database, userId: string, keyId?: string) {
  const access = await accountAccess(db, userId)
  requireActive(access.disabled)
  return keyId ? [access.policy, await keyPolicy(db, keyId)] : [access.policy]
}

export async function requireDestination(db: D1Database, userId: string, folderId: string | null, policies: Policy[], action: Action = 'create') {
  if (folderId && !await db.prepare('SELECT id FROM folders WHERE id = ?1 AND user_id = ?2 AND deleted_at IS NULL').bind(folderId, userId).first())
    throw ApiError.notFound('Folder not found')
  const row = await db.prepare("WITH candidate AS (SELECT ?1 AS user_id, ?2 AS folder_id, '' AS id) SELECT 1 AS ok FROM candidate n WHERE " +
    combinedPredicate(policies, action)).bind(userId, folderId).first()
  if (!row) throw ApiError.forbidden('Destination access denied')
}

export async function assertStableTags(db: D1Database, userId: string, noteId: string, content: string, policies: Policy[]) {
  const { extractTags } = await import('@shared/markdown-utils')
  const { results } = await db.prepare('SELECT t.id, t.name FROM tags t WHERE t.user_id = ?2 AND t.id IN (SELECT tag_id FROM note_tags WHERE note_id = ?1)')
    .bind(noteId, userId).all<{ id: string; name: string }>()
  const before = new Set(results.map(r => r.name.toLowerCase()))
  const after = new Set(extractTags(content).map(n => n.toLowerCase()))
  const changed = [...new Set([...before, ...after])].filter(name => before.has(name) !== after.has(name))
  for (const name of changed) {
    const tag = await db.prepare('SELECT id FROM tags WHERE user_id = ?1 AND name = ?2 COLLATE NOCASE')
      .bind(userId, name).first<{ id: string }>()
    if (!tag) throw ApiError.forbidden('Creating tags requires unrestricted access')
    await requireResource(db, userId, 'tag', tag.id, policies, 'update')
    for (const policy of policies) {
      if (policy.mode === 'all') continue
      for (const rule of policy.rules.filter(r => r.type === 'tag' && r.id === tag.id)) {
        for (const action of rule.actions.filter(a => a === 'update' || a === 'delete')) {
          await requireNote(db, userId, noteId, policies, action)
        }
      }
    }
  }
}

export function folderVisible(policies: Policy[], alias = 'f') {
  const terms = policies.map(policy => {
    if (policy.mode === 'all') return '1'
    const matches = policy.rules.filter(r => r.type === 'folder' && r.actions.includes('read')).map(r => {
      const id = literal(r.id!)
      if (!r.descendants) return alias + '.id = ' + id
      return alias + '.id IN (WITH RECURSIVE tree(id) AS (SELECT id FROM folders WHERE id = ' + id +
        ' AND user_id = ' + alias + '.user_id AND deleted_at IS NULL UNION SELECT child.id FROM folders child JOIN tree ON child.parent_id = tree.id WHERE child.user_id = ' +
        alias + '.user_id AND child.deleted_at IS NULL) SELECT id FROM tree)'
    })
    return matches.length ? '(' + matches.join(' OR ') + ')' : '0'
  }).join(' AND ')
  return '((' + (terms || '1') + ') OR EXISTS (SELECT 1 FROM notes n WHERE n.user_id = ' + alias +
    '.user_id AND n.folder_id = ' + alias + '.id AND ' + combinedPredicate(policies, 'read') + '))'
}

export function tagVisible(policies: Policy[], alias = 't') {
  const terms = policies.map(policy => {
    if (policy.mode === 'all') return '1'
    const ids = policy.rules.filter(r => r.type === 'tag' && r.actions.includes('read')).map(r => literal(r.id!))
    return ids.length ? alias + '.id IN (' + ids.join(',') + ')' : '0'
  }).join(' AND ')
  return '((' + (terms || '1') + ') OR EXISTS (SELECT 1 FROM note_tags nt JOIN notes n ON n.id = nt.note_id WHERE nt.tag_id = ' +
    alias + '.id AND n.user_id = ' + alias + '.user_id AND ' + combinedPredicate(policies, 'read') + '))'
}

export async function requireResource(db: D1Database, userId: string, type: 'folder' | 'tag',
  id: string, policies: Policy[], action: Action) {
  const table = type === 'folder' ? 'folders' : 'tags'
  const row = await db.prepare('SELECT id FROM ' + table + ' WHERE user_id = ?1 AND id = ?2' +
    (type === 'folder' ? ' AND deleted_at IS NULL' : '')).bind(userId, id).first()
  if (!row) throw ApiError.notFound('Resource not found')
  const ancestors = new Set([id])
  if (type === 'folder') {
    const { results } = await db.prepare(`WITH RECURSIVE parents(id, parent_id) AS (
      SELECT id, parent_id FROM folders WHERE id = ?1 AND user_id = ?2 AND deleted_at IS NULL
      UNION SELECT f.id, f.parent_id FROM folders f JOIN parents p ON f.id = p.parent_id
        WHERE f.user_id = ?2 AND f.deleted_at IS NULL
    ) SELECT id FROM parents`).bind(id, userId).all<{ id: string }>()
    results.forEach(r => ancestors.add(r.id))
  }
  const allowed = policies.every(p => p.mode === 'all' || p.rules.some(r => r.type === type &&
    r.actions.includes(action) && (r.id === id || type === 'folder' && r.descendants && ancestors.has(r.id ?? ''))))
  if (!allowed) throw ApiError.notFound('Resource not found or access denied')
}

export async function deleteEmptyResource(db: D1Database, userId: string, type: 'folder' | 'tag', id: string) {
  const now = Date.now()
  const mutation = type === 'folder'
    ? db.prepare(`UPDATE folders SET deleted_at = ?1, updated_at = ?1 WHERE id = ?2 AND user_id = ?3
        AND deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM folders f WHERE f.user_id = ?3 AND f.parent_id = ?2 AND f.deleted_at IS NULL)
        AND NOT EXISTS (SELECT 1 FROM notes n WHERE n.user_id = ?3 AND n.folder_id = ?2)`).bind(now, id, userId)
    : db.prepare(`DELETE FROM tags WHERE id = ?2 AND user_id = ?3
        AND NOT EXISTS (SELECT 1 FROM note_tags WHERE tag_id = ?2)`).bind(now, id, userId)
  const change = db.prepare("INSERT INTO changes (user_id, entity, entity_id, op, at) SELECT ?1, ?2, ?3, 'delete', ?4 WHERE changes() > 0")
    .bind(userId, type, id, now)
  const [result] = await db.batch([mutation, change])
  if (!result?.meta.changes) throw ApiError.conflict('Only empty resources can be deleted with restricted access')
  return { ok: true }
}

export function requireTagCreation(policies: Policy[]) {
  if (!policies.every(p => p.mode === 'all' || p.rules.some(r => r.type === 'tag_collection' && r.actions.includes('create'))))
    throw ApiError.forbidden('Tag creation denied')
}
