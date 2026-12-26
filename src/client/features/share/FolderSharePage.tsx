import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronRight, FileText, Folder, Menu } from 'lucide-react'
import type { PublicFolderTree } from '@shared/folder-share'
import type { PublicNote } from '@shared/types'
import { api, ApiError } from '../../lib/api'
import { Button } from '../../components/primitives'
import { Input } from '../../components/form'
import { renderMarkdown } from '../../lib/markdown/renderer'
import { enhancePreview, renderPendingMermaid } from '../../lib/markdown/enhance'
import { Logo } from '../../components/primitives'
import { t } from '../../lib/i18n'
import { useBranding } from '../../store/branding'
import { addShareAccess } from './SharePage'
import { ShareFooter, useShareLayout } from './ShareDesign'

export function FolderSharePage({ slug }: { slug: string }) {
  const [tree, setTree] = useState<PublicFolderTree | null>(null)
  const [noteId, setNoteId] = useState(() => new URLSearchParams(location.search).get('note'))
  const [note, setNote] = useState<PublicNote | null>(null)
  const [error, setError] = useState('')
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [navOpen, setNavOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [locked, setLocked] = useState(false)
  const [password, setPassword] = useState('')
  const [unlocking, setUnlocking] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const host = useRef<HTMLDivElement>(null)
  const layout = useShareLayout()
  const brand = useBranding(s => s.name)
  const index = useMemo(() => {
    const folders = new Map<string, PublicFolderTree['folders'][number]>()
    const children = new Map<string, PublicFolderTree['folders']>()
    const notes = new Map<string, PublicFolderTree['notes']>()
    for (const f of tree?.folders ?? []) {
      folders.set(f.id, f)
      if (f.parentId) {
        const siblings = children.get(f.parentId) ?? []
        siblings.push(f); children.set(f.parentId, siblings)
      }
    }
    for (const n of tree?.notes ?? []) {
      const siblings = notes.get(n.folderId) ?? []
      siblings.push(n); notes.set(n.folderId, siblings)
    }
    return { folders, children, notes }
  }, [tree])
  useEffect(() => {
    const controller = new AbortController()
    void api.folderShare.tree(slug, controller.signal).then(result => {
      setTree(result)
      const open = new Set([result.rootId])
      const initial = new URLSearchParams(location.search).get('note')
      let parent = result.notes.find(n => n.id === initial)?.folderId
      while (parent && !open.has(parent)) {
        open.add(parent)
        parent = result.folders.find(f => f.id === parent)?.parentId ?? undefined
      }
      setExpanded(open)
      setLocked(false); setError('')
    }).catch(e => {
      if (controller.signal.aborted) return
      if (e instanceof ApiError && e.status === 401) setLocked(true)
      else setError(e instanceof Error ? e.message : String(e))
    })
    return () => controller.abort()
  }, [slug, attempt])
  useEffect(() => {
    const pop = () => setNoteId(new URLSearchParams(location.search).get('note'))
    window.addEventListener('popstate', pop)
    return () => window.removeEventListener('popstate', pop)
  }, [])
  useEffect(() => {
    setNote(null)
    if (!noteId || !tree) { setLoading(false); setError(''); return }
    const controller = new AbortController()
    setLoading(true); setError('')
    void api.folderShare.note(slug, noteId, controller.signal).then(setNote)
      .catch(e => { if (!controller.signal.aborted) setError(String(e)) })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [slug, noteId, tree])
  const html = useMemo(() => note ? addShareAccess(renderMarkdown(note.content).html, slug, true) : '', [note, slug])
  useEffect(() => {
    const element = host.current
    if (!element || !html) return
    let cancelled = false
    void (async () => {
      await enhancePreview(element, { math: true, mermaid: true, dark: document.documentElement.dataset.theme === 'dark', codeBlockCollapseLines: 24 })
      if (!cancelled) await renderPendingMermaid(element, document.documentElement.dataset.theme === 'dark', { isCurrent: () => !cancelled })
    })()
    return () => { cancelled = true }
  }, [html])
  const select = (id: string | null) => {
    const url = new URL(location.href)
    if (id) url.searchParams.set('note', id)
    else url.searchParams.delete('note')
    history.pushState(null, '', url)
    setNoteId(id); setNavOpen(false)
  }
  const toggle = (id: string) => setExpanded(current => {
    const next = new Set(current)
    if (next.has(id)) next.delete(id); else next.add(id)
    return next
  })
  const folder = (id: string, depth: number): React.ReactNode => {
    if (!tree || depth > 64) return null
    const current = index.folders.get(id)
    if (!current) return null
    const open = expanded.has(id)
    return <div key={id}>
      <button type="button" aria-expanded={open} onClick={() => toggle(id)}
        className="flex w-full items-center gap-1.5 rounded px-2 py-2 text-left text-[13px] hover:bg-[var(--bg-hover)]"
        style={{ paddingLeft: 8 + depth * 14 }}>
        {open ? <ChevronDown size={14}/> : <ChevronRight size={14}/>}<Folder size={15}/><span className="truncate">{current.name}</span>
      </button>
      {open && <>
        {index.children.get(id)?.map(f => folder(f.id, depth + 1))}
        {index.notes.get(id)?.map(n => <button key={n.id} type="button"
          aria-current={noteId === n.id ? 'page' : undefined} onClick={() => select(n.id)}
          className={'flex w-full items-center gap-2 rounded py-2 pr-2 text-left text-[13px] ' + (noteId === n.id ? 'bg-[var(--accent-soft)]' : 'hover:bg-[var(--bg-hover)]')}
          style={{ paddingLeft: 28 + depth * 14 }}><FileText size={14} className="shrink-0"/><span className="truncate">{n.title || t('common.untitled_note')}</span></button>)}
      </>}
    </div>
  }
  return <div style={layout.style} className="flex h-full flex-col bg-[var(--bg-base)] text-[var(--text-primary)]">
    <header className="flex min-h-12 items-center gap-3 border-b border-[var(--border-subtle)] px-4">
      <button type="button" className="rounded p-2 md:hidden" aria-label={t('navigation.folder')} onClick={() => setNavOpen(v => !v)}><Menu size={18}/></button>
      <Logo size={17}/><strong>{tree?.siteName ?? brand}</strong><span className="text-[var(--text-tertiary)]">{tree?.name}</span>
    </header>
    <div className="relative flex min-h-0 flex-1">
      <aside className={(navOpen ? 'absolute inset-y-0 left-0 z-10 ' : 'hidden ') +
        'w-64 shrink-0 overflow-y-auto border-r border-[var(--border-subtle)] bg-[var(--bg-sunken)] p-2 md:static md:block'}>
        {tree && folder(tree.rootId, 0)}
      </aside>
      <main className="min-w-0 flex-1 overflow-y-auto px-4 py-7 md:px-8">
        <div className={layout.container + ' mx-auto'}>
          {locked ? <form className="mx-auto max-w-sm space-y-3 pt-12" onSubmit={event => {
            event.preventDefault()
            if (!password || unlocking) return
            setUnlocking(true); setError('')
            void api.folderShare.unlock(slug, password).then(() => {
              setPassword(''); setAttempt(n => n + 1)
            }).catch(e => setError(e instanceof Error ? e.message : String(e))).finally(() => setUnlocking(false))
          }}>
            <h1 className="text-lg font-semibold">{t('common.access_passcode')}</h1>
            <Input type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} />
            {error && <p role="alert">{error}</p>}
            <Button type="submit" disabled={!password || unlocking}>{t('share.view_content')}</Button>
          </form> : error ? <p role="alert">{error}</p> : !tree || loading ? <p>{t('common.loading')}</p> :
            note ? <article><h1 className="mb-6 text-2xl font-bold">{note.title || t('common.untitled_note')}</h1>
              <div ref={host} className="ink-prose" style={{ maxWidth: 'none' }} dangerouslySetInnerHTML={{ __html: html }}/>
            </article> : <h1 className="text-2xl font-bold">{tree.name}</h1>}
          <ShareFooter name={tree?.siteName ?? brand}/>
        </div>
      </main>
    </div>
  </div>
}
