// All public folder queries use the same live, user-scoped subtree.
export const SHARED_FOLDER_CTE = `WITH RECURSIVE shared_folders(id) AS (
  SELECT f.id FROM folder_shares s JOIN folders f ON f.id = s.folder_id AND f.user_id = s.user_id
   WHERE s.slug = ?1 AND f.deleted_at IS NULL
  UNION
  SELECT f.id FROM folders f JOIN shared_folders p ON f.parent_id = p.id
   JOIN folder_shares s ON s.slug = ?1 AND s.user_id = f.user_id
   WHERE f.deleted_at IS NULL
)`

export async function sharedFolderNote(db: D1Database, slug: string, noteId: string) {
  return db.prepare(`${SHARED_FOLDER_CTE}
    SELECT n.id, n.folder_id, n.title, n.content, n.created_at, n.updated_at, u.name, u.avatar_url
      FROM notes n JOIN shared_folders f ON f.id = n.folder_id
      JOIN folder_shares s ON s.slug = ?1 AND s.user_id = n.user_id
      JOIN users u ON u.id = n.user_id
     WHERE n.id = ?2 AND n.deleted_at IS NULL`)
    .bind(slug, noteId).first<{ id: string; folder_id: string; title: string; content: string;
      created_at: number; updated_at: number; name: string; avatar_url: string }>()
}
