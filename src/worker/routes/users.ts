import { normalizeDisplayName } from './auth'
import { Hono } from 'hono'
import type { AppBindings } from '../env'
import { requireAuth } from '../middleware/auth'
import { ApiError } from '../lib/errors'
import { newId } from '../lib/id'
import { hashPassword, normalizeUsername, USERNAME_PATTERN, validateNewPassword } from '../lib/password'
import { requireCurrentPassword } from '../lib/reauth'
import { JSON_BODY_LIMITS, readJson } from '../lib/request'
import { accountAccess, policySchema, validatePolicyOwnership } from '../permissions/policy'

export const usersRoutes = new Hono<AppBindings>()
usersRoutes.use('*', requireAuth, async (c, next) => {
  if (c.get('user').role !== 'owner') throw ApiError.forbidden('Owner access required')
  await next()
})

async function audit(db: D1Database, actor: string, target: string, action: string) {
  await db.prepare('INSERT INTO access_audit (id, actor_id, target_id, action, created_at) VALUES (?1, ?2, ?3, ?4, ?5)')
    .bind(newId(), actor, target, action, Date.now()).run()
}

async function targetUser(db: D1Database, id: string) {
  const row = await db.prepare('SELECT id, username, name, role, created_at, last_seen_at FROM users WHERE id = ?1')
    .bind(id).first<{ id: string; role: string }>()
  if (!row) throw ApiError.notFound('User not found')
  return row
}

usersRoutes.get('/', async c => {
  const { results } = await c.env.DB.prepare('SELECT id, username, name, role, created_at, last_seen_at FROM users ORDER BY created_at')
    .all<{ id: string }>()
  return c.json({ users: await Promise.all(results.map(async row => ({ ...row, ...await accountAccess(c.env.DB, row.id) }))) })
})

usersRoutes.post('/', async c => {
  const body = await readJson<{ username?: string; password?: string; currentPassword?: string }>(c, JSON_BODY_LIMITS.small)
  await requireCurrentPassword(c.env.DB, c.get('userId'), body.currentPassword)
  const username = normalizeUsername(typeof body.username === 'string' ? body.username : '')
  if (!USERNAME_PATTERN.test(username)) throw ApiError.badRequest('Invalid username')
  const weak = validateNewPassword(body.password)
  if (weak) throw ApiError.badRequest(weak)
  const id = newId(), now = Date.now()
  const result = await c.env.DB.prepare(
    "INSERT OR IGNORE INTO users (id, username, password_hash, login, name, role, created_at, last_seen_at) VALUES (?1, ?2, ?3, ?2, ?2, 'member', ?4, ?4)",
  ).bind(id, username, await hashPassword(body.password!), now).run()
  if (!result.meta.changes) throw ApiError.conflict('Username already exists')
  await audit(c.env.DB, c.get('userId'), id, 'user.create')
  return c.json({ id }, 201)
})

usersRoutes.patch('/:id', async c => {
  const id = c.req.param('id')
  await targetUser(c.env.DB, id)
  const body = await readJson<{ name?: string; currentPassword?: string }>(c, JSON_BODY_LIMITS.small)
  const name = normalizeDisplayName(body.name)
  if (!name) throw ApiError.badRequest('Invalid display name')
  await requireCurrentPassword(c.env.DB, c.get('userId'), body.currentPassword)
  await c.env.DB.prepare('UPDATE users SET name = ?1 WHERE id = ?2').bind(name, id).run()
  await audit(c.env.DB, c.get('userId'), id, 'user.update')
  return c.json({ ok: true })
})

usersRoutes.get('/:id/permissions', async c => {
  const id = c.req.param('id')
  await targetUser(c.env.DB, id)
  return c.json(await accountAccess(c.env.DB, id))
})

usersRoutes.put('/:id/permissions', async c => {
  const id = c.req.param('id')
  const target = await targetUser(c.env.DB, id)
  if (target.role === 'owner') throw ApiError.forbidden('Owner permissions cannot be restricted')
  const body = await readJson<{ policy?: unknown; currentPassword?: string; version?: number }>(c, JSON_BODY_LIMITS.settings)
  await requireCurrentPassword(c.env.DB, c.get('userId'), body.currentPassword)
  const parsed = policySchema.safeParse(body.policy)
  if (!parsed.success) throw ApiError.badRequest('Invalid permission policy')
  await validatePolicyOwnership(c.env.DB, id, parsed.data)
  const current = await accountAccess(c.env.DB, id)
  if (body.version !== current.version) throw ApiError.conflict('Permissions changed; reload and retry')
  const result = await c.env.DB.prepare(
    `INSERT INTO account_access (user_id, policy, updated_at, version) VALUES (?1, ?2, ?3, 1)
     ON CONFLICT(user_id) DO UPDATE SET policy = excluded.policy, updated_at = excluded.updated_at,
       version = account_access.version + 1 WHERE account_access.version = ?4`,
  ).bind(id, JSON.stringify(parsed.data), Date.now(), body.version).run()
  if (!result.meta.changes) throw ApiError.conflict('Permissions changed; reload and retry')
  await c.env.DB.prepare("INSERT INTO changes (user_id, entity, entity_id, op, at) VALUES (?1, 'access', ?1, 'upsert', ?2)").bind(id, Date.now()).run()
  await audit(c.env.DB, c.get('userId'), id, 'permissions.update')
  return c.json(await accountAccess(c.env.DB, id))
})

usersRoutes.put('/:id/status', async c => {
  const id = c.req.param('id'), target = await targetUser(c.env.DB, id)
  if (target.role === 'owner') throw ApiError.forbidden('Owner cannot be disabled')
  const body = await readJson<{ disabled?: boolean; currentPassword?: string }>(c, JSON_BODY_LIMITS.small)
  if (typeof body.disabled !== 'boolean') throw ApiError.badRequest('Invalid status')
  await requireCurrentPassword(c.env.DB, c.get('userId'), body.currentPassword)
  const db = c.env.DB
  const statements = [db.prepare(
    `INSERT INTO account_access (user_id, disabled, auth_epoch, updated_at) VALUES (?1, ?2, 1, ?3)
     ON CONFLICT(user_id) DO UPDATE SET disabled = excluded.disabled, auth_epoch = account_access.auth_epoch + 1,
       version = account_access.version + 1, updated_at = excluded.updated_at`,
  ).bind(id, body.disabled ? 1 : 0, Date.now())]
  if (body.disabled) statements.push(...revokeCredentials(db, id))
  await db.batch(statements)
  await audit(db, c.get('userId'), id, body.disabled ? 'user.disable' : 'user.enable')
  return c.json({ ok: true })
})

function revokeCredentials(db: D1Database, id: string) {
  return [
    db.prepare('DELETE FROM sessions WHERE user_id = ?1').bind(id),
    db.prepare('DELETE FROM totp_login_challenges WHERE user_id = ?1').bind(id),
    db.prepare('UPDATE mcp_api_keys SET revoked_at = ?1 WHERE user_id = ?2 AND revoked_at IS NULL').bind(Date.now(), id),
  ]
}

usersRoutes.post('/:id/reset-password', async c => {
  const id = c.req.param('id')
  const target = await targetUser(c.env.DB, id)
  if (target.role === 'owner') throw ApiError.forbidden('Use account settings to change the owner password')
  const body = await readJson<{ newPassword?: string; currentPassword?: string }>(c, JSON_BODY_LIMITS.small)
  await requireCurrentPassword(c.env.DB, c.get('userId'), body.currentPassword)
  const weak = validateNewPassword(body.newPassword)
  if (weak) throw ApiError.badRequest(weak)
  const db = c.env.DB
  await db.batch([
    db.prepare('UPDATE users SET password_hash = ?1 WHERE id = ?2').bind(await hashPassword(body.newPassword!), id),
    db.prepare(`INSERT INTO account_access (user_id, auth_epoch, updated_at) VALUES (?1, 1, ?2)
      ON CONFLICT(user_id) DO UPDATE SET auth_epoch = account_access.auth_epoch + 1, updated_at = excluded.updated_at`)
      .bind(id, Date.now()),
    ...revokeCredentials(db, id),
  ])
  await audit(db, c.get('userId'), id, 'password.reset')
  return c.json({ ok: true })
})

usersRoutes.get('/:id/audit', async c => {
  await targetUser(c.env.DB, c.req.param('id'))
  const { results } = await c.env.DB.prepare(
    'SELECT actor_id, action, created_at FROM access_audit WHERE target_id = ?1 ORDER BY created_at DESC LIMIT 100',
  ).bind(c.req.param('id')).all()
  return c.json({ records: results })
})
