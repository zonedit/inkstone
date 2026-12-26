export interface FolderShareInfo {
  slug: string
  folderId: string
  url: string
  createdAt: number
}

export interface PublicFolderTree {
  name: string
  rootId: string
  siteName: string
  folders: Array<{ id: string; parentId: string | null; name: string }>
  notes: Array<{ id: string; folderId: string; title: string }>
}
