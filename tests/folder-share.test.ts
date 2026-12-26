import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { SHARED_FOLDER_CTE } from '../src/worker/lib/folder-share'

describe('public folder scope', () => {
  it('follows the live subtree and excludes other users and deleted folders', () => {
    const db = new DatabaseSync(':memory:')
    try {
      db.exec(`
        CREATE TABLE folders(id TEXT, user_id TEXT, parent_id TEXT, deleted_at INTEGER);
        CREATE TABLE folder_shares(slug TEXT, folder_id TEXT, user_id TEXT);
        INSERT INTO folders VALUES ('root','a',NULL,NULL), ('child','a','root',NULL),
          ('other','b','root',NULL), ('trash','a','root',1), ('outside','a',NULL,NULL);
        INSERT INTO folder_shares VALUES ('token','root','a');
      `)
      const query = db.prepare(SHARED_FOLDER_CTE + ' SELECT id FROM shared_folders ORDER BY id')
      const ids = () => query.all({ '?1': 'token' }).map(row => row.id)
      expect(ids()).toEqual(['child', 'root'])
      db.exec("UPDATE folders SET parent_id = 'outside' WHERE id = 'child'")
      expect(ids()).toEqual(['root'])
      db.exec("DELETE FROM folder_shares")
      expect(ids()).toEqual([])
    } finally { db.close() }
  })
})
