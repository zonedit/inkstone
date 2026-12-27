export interface FolderShareInfo {
  views: number
  slug: string
  folderId: string
  url: string
  createdAt: number
  hasPassword: boolean
  expiresAt: number | null
}

export interface FolderShareListItem extends FolderShareInfo {
  folderName: string
}

export interface PublicFolderTree {
  name: string
  rootId: string
  siteName: string
  folders: Array<{ id: string; parentId: string | null; name: string }>
  notes: Array<{ id: string; folderId: string; title: string }>
}
