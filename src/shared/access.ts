export type AccessAction = 'read' | 'create' | 'update' | 'delete'
export interface AccessRule {
  type: 'folder' | 'note' | 'tag' | 'root' | 'tag_collection'
  id?: string
  descendants?: boolean
  actions: AccessAction[]
}
export type AccessPolicy = { mode: 'all' } | { mode: 'rules'; rules: AccessRule[] }
export interface ManagedUser {
  id: string
  username: string
  name: string
  role: 'owner' | 'member'
  created_at: number
  last_seen_at: number
  disabled: boolean
  policy: AccessPolicy
  version: number
}
