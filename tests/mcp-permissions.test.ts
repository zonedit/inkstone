// @vitest-environment node
import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { combinedPredicate, folderVisible, tagVisible, parsePolicy, policySchema, requireDestination, requireResource, requireNote, assertStableTags, type Policy } from '../src/worker/permissions/policy'

const folder = '00000000000000000000000001'
const child = '00000000000000000000000002'
const tag = '00000000000000000000000003'
const note = '00000000000000000000000004'
const folderPolicy: Policy = { mode: 'rules', rules: [{ type: 'folder', id: folder, descendants: true, actions: ['read', 'update'] }] }
const tagPolicy: Policy = { mode: 'rules', rules: [{ type: 'tag', id: tag, actions: ['read'] }] }
let db: DatabaseSync
beforeEach(() => {
  db = new DatabaseSync(':memory:')
  db.exec(`
    CREATE TABLE folders(id TEXT, user_id TEXT, parent_id TEXT, deleted_at INTEGER);
    CREATE TABLE notes(id TEXT, user_id TEXT, folder_id TEXT);
    CREATE TABLE tags(id TEXT, user_id TEXT);
    CREATE TABLE note_tags(note_id TEXT, tag_id TEXT);
    INSERT INTO folders VALUES ('${folder}', 'a', NULL, NULL), ('${child}', 'a', '${folder}', NULL),
      ('other', 'b', '${folder}', NULL);
    INSERT INTO notes VALUES ('${note}', 'a', '${child}'), ('root', 'a', NULL), ('foreign', 'b', '${child}');
    INSERT INTO tags VALUES ('${tag}', 'a');
    INSERT INTO note_tags VALUES ('${note}', '${tag}'), ('foreign', '${tag}');
  `)
})
afterEach(() => db.close())
function notes(policies: Policy[], action: 'read' | 'update' | 'delete') {
  return db.prepare("SELECT n.id FROM notes n WHERE n.user_id = 'a' AND " + combinedPredicate(policies, action) + ' ORDER BY n.id')
    .all().map(row => row.id)
}
describe('resource policies', () => {
  it('inherits folders without crossing account boundaries', () => {
    expect(notes([folderPolicy], 'read')).toEqual([note])
    expect(notes([folderPolicy], 'update')).toEqual([note])
    expect(notes([folderPolicy], 'delete')).toEqual([])
  })
  it('intersects account and key policies', () => {
    expect(notes([folderPolicy, tagPolicy], 'read')).toEqual([note])
    expect(notes([folderPolicy, tagPolicy], 'update')).toEqual([])
    expect(notes([{ mode: 'rules', rules: [] }], 'read')).toEqual([])
  })
  it('filters folder and tag metadata', () => {
    const folders = db.prepare("SELECT f.id FROM folders f WHERE f.user_id = 'a' AND " + folderVisible([folderPolicy]) + ' ORDER BY f.id').all()
    expect(folders.map(r => r.id)).toEqual([folder, child])
    const tags = db.prepare("SELECT t.id FROM tags t WHERE t.user_id = 'a' AND " + tagVisible([tagPolicy])).all()
    expect(tags.map(r => r.id)).toEqual([tag])
  })
  it('fails closed on invalid policies and requires read in every rule', () => {
    expect(parsePolicy('{broken')).toEqual({ mode: 'rules', rules: [] })
    expect(policySchema.safeParse({ mode: 'rules', rules: [{ type: 'note', id: note, actions: ['delete'] }] }).success).toBe(false)
    expect(policySchema.safeParse({ mode: 'rules', rules: [{ type: 'folder', id: "x' OR 1=1", actions: ['read'] }] }).success).toBe(false)
  })
})

function adapter(): D1Database {
  return {
    prepare(sql: string) {
      let values: unknown[] = []
      const statement = {
        bind(...args: unknown[]) { values = args; return statement },
        async first() { return db.prepare(sql).get(Object.fromEntries(values.map((v, i) => ['?' + (i + 1), v])) as never) ?? null },
        async all() { return { results: db.prepare(sql).all(Object.fromEntries(values.map((v, i) => ['?' + (i + 1), v])) as never) } },
      }
      return statement
    },
  } as unknown as D1Database
}

it('checks destination and resource ownership', async () => {
  const d1 = adapter()
  await expect(requireResource(d1, 'a', 'folder', child, [folderPolicy], 'update')).resolves.toBeUndefined()
  await expect(requireResource(d1, 'b', 'folder', child, [folderPolicy], 'read')).rejects.toThrow()
  await expect(requireNote(d1, 'a', note, [tagPolicy], 'update')).rejects.toThrow()
  await expect(requireDestination(d1, 'a', child, [folderPolicy])).rejects.toThrow()
  const create: Policy = { mode: 'rules', rules: [{ type: 'folder', id: folder, descendants: true, actions: ['read', 'create'] }] }
  await expect(requireDestination(d1, 'a', child, [create])).resolves.toBeUndefined()
  await expect(requireDestination(d1, 'b', child, [create])).rejects.toThrow()
})

it('does not allow tag changes without tag permission', async () => {
  db.exec(`ALTER TABLE tags ADD COLUMN name TEXT; UPDATE tags SET name = 'secret';`)
  await expect(assertStableTags(adapter(), 'a', note, '', [folderPolicy])).rejects.toThrow()
})

it('migrates existing keys to the compatibility policy without overwriting configured rules', () => {
  const source = readFileSync(new URL('../src/worker/db/schema.ts', import.meta.url), 'utf8')
  const migration = source.split('    version: 14,')[1]!.split('    ],')[0]!
  const statements = [...migration.matchAll(/`([^`]+)`/g)].map(match => match[1]!)
  db.exec("CREATE TABLE mcp_api_keys(id TEXT PRIMARY KEY); INSERT INTO mcp_api_keys VALUES ('old');")
  for (const sql of statements) db.exec(sql)
  expect(db.prepare("SELECT policy FROM mcp_key_access WHERE key_id = 'old'").get()?.policy).toBe('{"mode":"all"}')
  db.exec(`UPDATE mcp_key_access SET policy = '{"mode":"rules","rules":[]}' WHERE key_id = 'old';`)
  for (const sql of statements) db.exec(sql)
  expect(db.prepare("SELECT policy FROM mcp_key_access WHERE key_id = 'old'").get()?.policy).toBe('{"mode":"rules","rules":[]}')
})
