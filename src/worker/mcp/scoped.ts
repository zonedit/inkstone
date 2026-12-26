import { runIdempotent } from './operations'
import { readMcpAttachment, uploadMcpAttachment } from './library'
import { createMcpFolder, updateMcpFolder, updateMcpTag, createMcpTag } from './library'
import { McpServer, type ServerContext } from '@modelcontextprotocol/server'
import { z } from 'zod'
import { extractTags } from '@shared/markdown-utils'
import { ApiError } from '../lib/errors'
import { sha256Hex } from '../lib/encoding'
import { combinedPredicate, folderVisible, tagVisible, requestPolicies, requireNote, requireDestination, requireResource, deleteEmptyResource, requireTagCreation } from '../permissions/policy'
import { getMcpPreferences, MCP_SCOPES } from './settings'
import { fetchMcpNote, readMcpNote } from './retrieval'
import { createMcpNote, editMcpNote, organizeMcpNote, trashMcpNote, restoreMcpNote } from './writes'
import type { InkstoneMcpServerOptions } from './server'

export function createScopedMcpServer(options: InkstoneMcpServerOptions) {
  const server = new McpServer({ name: 'Inkstone Knowledge Base', version: '1.0.0' })
  const { env, auth, origin } = options
  const db = env.DB, user = auth.userId
  const id = z.string().regex(/^[0-9a-hjkmnp-tv-z]{26}$/)
  const op = z.string().min(8).max(128)
  const rev = z.number().int().positive()
  const output = z.object({ data: z.record(z.string(), z.unknown()) })
  const config = (title: string) => ({ title, inputSchema: z.object({}), outputSchema: output })
  async function run(ctx: ServerContext, scope: string, fn: (policies: Awaited<ReturnType<typeof requestPolicies>>) => Promise<unknown>, direct = false) {
    try {
      const scopes = ctx.http?.authInfo?.scopes ?? auth.scopes
      if (!scopes.includes(scope)) throw ApiError.forbidden('Required scope: ' + scope)
      const prefs = await getMcpPreferences(db, user)
      if (scope === MCP_SCOPES.write && !prefs.writeEnabled || scope === MCP_SCOPES.trash && !prefs.trashEnabled)
        throw ApiError.forbidden('Operation disabled in MCP settings')
      const policies = await requestPolicies(db, user, auth.keyId)
      const value = await fn(policies)
      const data = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : { value }
      return { content: [{ type: 'text' as const, text: JSON.stringify(data) }], structuredContent: direct ? data : { data } }
    } catch (error) {
      const message = error instanceof ApiError ? error.message : 'Request failed'
      return { isError: true as const, content: [{ type: 'text' as const, text: JSON.stringify({ error: message }) }] }
    }
  }
  async function operationId(value: string, policies: Awaited<ReturnType<typeof requestPolicies>>) {
    return sha256Hex(JSON.stringify([user, auth.keyId ?? 'oauth', policies, value]))
  }
  const context = (policies: Awaited<ReturnType<typeof requestPolicies>>) => ({
    env, origin, userId: user, ftsEnabled: options.ftsEnabled, executionCtx: options.executionCtx, policies,
  })
  const readable = async (noteId: string, policies: Awaited<ReturnType<typeof requestPolicies>>) =>
    requireNote(db, user, noteId, policies, 'read')
  const writable = async (noteId: string, policies: Awaited<ReturnType<typeof requestPolicies>>, action: 'update' | 'delete') => {
    await readable(noteId, policies)
    await requireNote(db, user, noteId, policies, action)
  }
  server.registerTool('fetch', { ...config('Fetch note'), inputSchema: z.object({ id }), outputSchema: undefined },
    async ({ id: noteId }, ctx) => run(ctx, MCP_SCOPES.read, async policies => {
      await readable(noteId, policies)
      return fetchMcpNote(db, user, origin, noteId)
    }, true))
  server.registerTool('read_note', { ...config('Read note'), inputSchema: z.object({
    note_id: id, section: z.string().max(300).optional(), cursor: z.string().max(32).optional(),
    max_chars: z.number().int().min(1000).max(40000).optional(),
  }) }, async (input, ctx) => run(ctx, MCP_SCOPES.read, async policies => {
    await readable(input.note_id, policies)
    return readMcpNote(db, user, origin, { noteId: input.note_id, section: input.section, cursor: input.cursor, maxChars: input.max_chars })
  }))
  for (const name of ['search', 'search_notes'] as const) {
    server.registerTool(name, { ...config('Search accessible notes'), inputSchema: z.object({
      query: z.string().trim().min(1).max(512), limit: z.number().int().min(1).max(50).optional(),
    }), outputSchema: undefined }, async (input, ctx) => run(ctx, MCP_SCOPES.read, async policies => {
      const { results } = await db.prepare('SELECT n.id, n.title, n.excerpt, n.rev FROM notes n WHERE n.user_id = ?1 AND n.deleted_at IS NULL AND ' +
        combinedPredicate(policies, 'read') + ' AND (instr(lower(n.title), lower(?2)) > 0 OR instr(lower(n.content), lower(?2)) > 0) ORDER BY n.updated_at DESC LIMIT ?3')
        .bind(user, input.query, input.limit ?? 10).all<{ id: string; title: string; excerpt: string; rev: number }>()
      const hits = results.map(r => ({ ...r, url: origin + '/n/' + r.id }))
      return { results: name === 'search' ? hits.map(({ id, title, url }) => ({ id, title, url })) : hits }
    }, name === 'search'))
  }
  server.registerTool('list_notes', { ...config('List accessible notes'), inputSchema: z.object({
    cursor: id.optional(), limit: z.number().int().min(1).max(50).default(20),
  }) }, async (input, ctx) => run(ctx, MCP_SCOPES.read, async policies => {
    const { results } = await db.prepare('SELECT n.id, n.title, n.excerpt, n.rev FROM notes n WHERE n.user_id = ?1 AND n.id > ?2 AND ' +
      combinedPredicate(policies, 'read') + ' AND n.deleted_at IS NULL ORDER BY n.id LIMIT ?3')
      .bind(user, input.cursor ?? '', input.limit + 1).all<{ id: string; title: string; excerpt: string; rev: number }>()
    return { notes: results.slice(0, input.limit).map(r => ({ ...r, url: origin + '/n/' + r.id })),
      next_cursor: results.length > input.limit ? results[input.limit - 1]!.id : null }
  }))
  for (const kind of ['folders', 'tags'] as const) {
    server.registerTool('list_' + kind, config('List accessible ' + kind), async (_, ctx) => run(ctx, MCP_SCOPES.read, async policies => {
      const sql = kind === 'folders'
        ? 'SELECT f.id, f.name, f.parent_id FROM folders f WHERE f.user_id = ?1 AND f.deleted_at IS NULL AND ' + folderVisible(policies)
        : 'SELECT t.id, t.name FROM tags t WHERE t.user_id = ?1 AND ' + tagVisible(policies)
      return { [kind]: (await db.prepare(sql).bind(user).all()).results }
    }))
  }
  server.registerTool('create_folder', { ...config('Create folder'), inputSchema: z.object({
    operation_id: op, name: z.string().trim().min(1).max(120), parent_id: id.nullable().optional(),
  }) }, async (input, ctx) => run(ctx, MCP_SCOPES.write, async policies => {
    await requireDestination(db, user, input.parent_id ?? null, policies)
    return createMcpFolder(context(policies), { operationId: await operationId(input.operation_id, policies),
      name: input.name, parentId: input.parent_id })
  }))
  server.registerTool('update_folder', { ...config('Update folder metadata'), inputSchema: z.object({
    operation_id: op, folder_id: id, expected_updated_at: rev, name: z.string().max(120).optional(), color: z.string().nullable().optional(),
  }) }, async (input, ctx) => run(ctx, MCP_SCOPES.write, async policies => {
    await requireResource(db, user, 'folder', input.folder_id, policies, 'update')
    return updateMcpFolder(context(policies), { operationId: await operationId(input.operation_id, policies),
      folderId: input.folder_id, expectedUpdatedAt: input.expected_updated_at, name: input.name, color: input.color })
  }))
  server.registerTool('create_tag', { ...config('Create tag'), inputSchema: z.object({
    operation_id: op, name: z.string().trim().min(1).max(60), color: z.string().nullable().optional(),
  }) }, async (input, ctx) => run(ctx, MCP_SCOPES.write, async policies => {
    requireTagCreation(policies)
    return createMcpTag(context(policies), { operationId: await operationId(input.operation_id, policies), name: input.name, color: input.color })
  }))
  server.registerTool('update_tag', { ...config('Update tag color'), inputSchema: z.object({
    operation_id: op, tag_id: id, color: z.string().nullable(),
  }) }, async (input, ctx) => run(ctx, MCP_SCOPES.write, async policies => {
    await requireResource(db, user, 'tag', input.tag_id, policies, 'update')
    await updateMcpTag(context(policies), { operationId: await operationId(input.operation_id, policies), tagId: input.tag_id, color: input.color })
    return { ok: true, tag_id: input.tag_id }
  }))
  for (const type of ['folder', 'tag'] as const) {
    server.registerTool('delete_' + type, { ...config('Delete empty ' + type), inputSchema: z.object({
      resource_id: id, operation_id: op,
    }) }, async (input, ctx) => run(ctx, MCP_SCOPES.trash, async policies => {
      return runIdempotent({
        db, userId: user, operationId: await operationId(input.operation_id, policies),
        tool: 'delete_' + type, request: input,
        execute: async () => {
          await requireResource(db, user, type, input.resource_id, policies, 'delete')
          return deleteEmptyResource(db, user, type, input.resource_id)
        },
      })
    }))
  }
  server.registerTool('read_attachment', { ...config('Read associated attachment'), inputSchema: z.object({
    attachment_id: id, cursor: z.number().int().nonnegative().optional(), max_bytes: z.number().int().min(1024).max(1048576).optional(),
  }) }, async (input, ctx) => run(ctx, MCP_SCOPES.read, async policies => {
    const row = await db.prepare('SELECT note_id FROM attachments WHERE id = ?1 AND user_id = ?2')
      .bind(input.attachment_id, user).first<{ note_id: string | null }>()
    if (!row?.note_id) throw ApiError.notFound('Attachment not found')
    await readable(row.note_id, policies)
    return readMcpAttachment(env, user, { attachmentId: input.attachment_id, cursor: input.cursor, maxBytes: input.max_bytes })
  }))
  server.registerTool('upload_attachment', { ...config('Upload associated attachment'), inputSchema: z.object({
    operation_id: op, note_id: id, filename: z.string().min(1).max(180), mime: z.string().max(255), data: z.string().min(1).max(36000000),
  }) }, async (input, ctx) => run(ctx, MCP_SCOPES.write, async policies => {
    await writable(input.note_id, policies, 'update')
    return uploadMcpAttachment(context(policies), { operationId: await operationId(input.operation_id, policies),
      noteId: input.note_id, filename: input.filename, mime: input.mime, base64: input.data })
  }))
  server.registerTool('create_note', { ...config('Create note'), inputSchema: z.object({
    operation_id: op, title: z.string().max(512).optional(), content: z.string().max(2100000).default(''), folder_id: id.nullable().optional(),
  }) }, async (input, ctx) => run(ctx, MCP_SCOPES.write, async policies => {
    if (extractTags(input.content).length) throw ApiError.forbidden('Creating tagged notes requires unrestricted access')
    await requireDestination(db, user, input.folder_id ?? null, policies)
    const note = await createMcpNote(context(policies), { operationId: await operationId(input.operation_id, policies),
      title: input.title, content: input.content, folderId: input.folder_id })
    await readable(note.id, policies)
    return { note }
  }))
  server.registerTool('edit_note', { ...config('Edit note'), inputSchema: z.object({
    operation_id: op, note_id: id, expected_rev: rev, operation: z.enum(['replace', 'replace_section', 'append', 'prepend', 'replace_all']),
    text: z.string().max(2100000), old_text: z.string().optional(), section: z.string().optional(), title: z.string().max(512).optional(),
  }) }, async (input, ctx) => run(ctx, MCP_SCOPES.write, async policies => {
    await writable(input.note_id, policies, 'update')
    const note = await editMcpNote(context(policies), { operationId: await operationId(input.operation_id, policies),
      noteId: input.note_id, expectedRev: input.expected_rev, operation: input.operation, text: input.text,
      oldText: input.old_text, section: input.section, title: input.title })
    return { note }
  }))
  server.registerTool('organize_note', { ...config('Organize note'), inputSchema: z.object({
    operation_id: op, note_id: id, expected_rev: rev, folder_id: id.nullable().optional(),
    starred: z.boolean().optional(), archived: z.boolean().optional(), pinned: z.boolean().optional(),
  }) }, async (input, ctx) => run(ctx, MCP_SCOPES.write, async policies => {
    await writable(input.note_id, policies, 'update')
    if (input.folder_id !== undefined) await requireDestination(db, user, input.folder_id, policies)
    const note = await organizeMcpNote(context(policies), { operationId: await operationId(input.operation_id, policies),
      noteId: input.note_id, expectedRev: input.expected_rev, ...(input.folder_id !== undefined ? { folderId: input.folder_id } : {}),
      starred: input.starred, archived: input.archived, pinned: input.pinned })
    return { note }
  }))
  for (const name of ['trash_note', 'restore_note'] as const) {
    server.registerTool(name, { ...config(name), inputSchema: z.object({ operation_id: op, note_id: id, expected_rev: rev }) },
      async (input, ctx) => run(ctx, name === 'trash_note' ? MCP_SCOPES.trash : MCP_SCOPES.write, async policies => {
        await writable(input.note_id, policies, name === 'trash_note' ? 'delete' : 'update')
        const fn = name === 'trash_note' ? trashMcpNote : restoreMcpNote
        return { note: await fn(context(policies), { operationId: await operationId(input.operation_id, policies),
          noteId: input.note_id, expectedRev: input.expected_rev }) }
      }))
  }
  return server
}
