import { useEffect, useState } from 'react'
import type { FolderShareInfo } from '@shared/folder-share'
import { LIMITS } from '@shared/constants'
import { Check, Copy, ExternalLink, Eye, Globe, Link2, Trash2 } from 'lucide-react'
import { Modal, Tooltip, confirm } from '../../components/overlay'
import { Badge, Button } from '../../components/primitives'
import { api } from '../../lib/api'
import { t } from '../../lib/i18n'
import { fullTime } from '../../lib/time'
import { useRelativeTime } from '../../lib/hooks'
import { resolveShareExpiry, KEEP_CURRENT_EXPIRY, needsNewSharePasscode } from '../share/share-form'
import { ShareOptions } from '../share/ShareOptions'

export function FolderSharePanel({ id, name, onClose, onChanged }: { id: string; name: string; onClose: () => void; onChanged?: () => void }) {
  const [share, setShare] = useState<FolderShareInfo | null | undefined>()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [protectedLink, setProtectedLink] = useState(false)
  const [password, setPassword] = useState('')
  const [expiry, setExpiry] = useState('0')
  const [date, setDate] = useState('')
  const [copied, setCopied] = useState(false)
  const createdTime = useRelativeTime(share?.createdAt ?? 0, Boolean(share))
  useEffect(() => {
    let active = true
    void api.folderShare.get(id).then(r => {
      if (!active) return
      setShare(r.share); setProtectedLink(Boolean(r.share?.hasPassword))
      setExpiry(r.share?.expiresAt ? KEEP_CURRENT_EXPIRY : '0')
    }).catch(e => { if (active) setMessage(String(e)) })
    return () => { active = false }
  }, [id])
  const run = async (action: () => Promise<void>) => {
    if (busy) return
    setBusy(true); setMessage('')
    try { await action() } catch (e) { setMessage(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false) }
  }
  const save = async () => {
    if (needsNewSharePasscode(protectedLink, Boolean(share?.hasPassword), password) ||
        password.length > LIMITS.passwordMaxLength) {
      setMessage(t('share.passcode_too_short')); return
    }
    let expiresIn: number | null | undefined
    try { expiresIn = resolveShareExpiry(expiry, date) }
    catch { setMessage(t('folders.share_date_error')); return }
    await run(async () => {
      const result = await api.folderShare.create(id, {
        password: protectedLink ? password || undefined : null, expiresIn,
      })
      setShare(result.share); setPassword('')
      setExpiry(result.share.expiresAt ? KEEP_CURRENT_EXPIRY : '0')
      onChanged?.(); setMessage(t('access.saved'))
    })
  }
  const revoke = () => void run(async () => {
    if (!await confirm({ title: t('share.revoke_this_public_link'), description: t('share.anyone_who_gets_the_link_will_immediately_lose_access'), confirmLabel: t('share.revoke_link'), tone: 'danger' })) return
    await api.folderShare.remove(id); setShare(null); setProtectedLink(false); setPassword(''); setExpiry('0'); onChanged?.()
  })
  const copy = () => void run(async () => {
    if (!share) return
    await navigator.clipboard.writeText(share.url)
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1400)
  })
  return <Modal open onClose={onClose} title={t('folders.share_title')} description={name} width={480}
    footer={share ? <>
      <Button variant="ghost" className="mr-auto text-[var(--danger)]" icon={<Trash2 size={13}/>} disabled={busy} onClick={revoke}>{t('share.revoke_link')}</Button>
      <Button variant="secondary" disabled={busy} onClick={onClose}>{t('share.done')}</Button>
      <Button variant="primary" loading={busy} onClick={() => void save()}>{t('share.update_settings')}</Button>
    </> : <>
      <Button variant="ghost" disabled={busy} onClick={onClose}>{t('common.cancel')}</Button>
      <Button variant="primary" icon={<Globe size={13}/>} loading={busy} disabled={share === undefined} onClick={() => void save()}>{t('share.generate_public_link')}</Button>
    </>}>
    <div className="space-y-4">
      {share && <div className="rounded-[var(--r-lg)] border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-3">
        <div className="flex items-center gap-2">
          <Link2 size={13} className="shrink-0 text-[var(--accent)]" />
          <input readOnly value={share.url} aria-label={t('share.public_link')} onFocus={e => e.currentTarget.select()}
            className="min-w-0 flex-1 bg-transparent font-mono text-[11.5px] text-[var(--text-secondary)] focus:outline-none" />
          <Button size="sm" variant={copied ? 'ghost' : 'secondary'} disabled={busy}
            icon={copied ? <Check size={12}/> : <Copy size={12}/>} onClick={copy}>{copied ? t('common.copied') : t('common.copy')}</Button>
          <Tooltip label={t('share.open_link')} side="left">
            <a href={share.url} target="_blank" rel="noreferrer" aria-label={t('share.open_link')}
              className="inline-flex size-8 items-center justify-center rounded-[var(--r-md)] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)]"><ExternalLink size={13}/></a>
          </Tooltip>
        </div>
        <div className="mt-2.5 flex flex-wrap items-center gap-2 border-t border-[var(--border-subtle)] pt-2.5 text-[11px] text-[var(--text-quaternary)]">
          <span className="inline-flex items-center gap-1"><Eye size={11} />{share.views}{t('share.visits')}</span>
          {share.hasPassword && <Badge tone="warning">{t('share.passcode_protected')}</Badge>}
          <span>{share.expiresAt ? t('share.expires_value0', { value0: fullTime(share.expiresAt) }) : t('share.never_expires_71ab34')}</span>
          <span className="ml-auto">{t('common.created')}{createdTime}</span>
        </div>
      </div>}
      <ShareOptions protectedLink={protectedLink} setProtectedLink={setProtectedLink}
        password={password} setPassword={setPassword} expiry={expiry} setExpiry={setExpiry}
        date={date} setDate={setDate} hasPassword={Boolean(share?.hasPassword)}
        expiresAt={share?.expiresAt ?? null} busy={busy} kind="folder" />
      <p className="rounded-[var(--r-md)] bg-[var(--bg-inset)] px-3 py-2.5 text-[11.5px] leading-relaxed text-[var(--text-tertiary)]">{t('folders.share_warning')}</p>
      {message && <p role="status" className="text-[12px] text-[var(--text-secondary)]">{message}</p>}
    </div>
  </Modal>
}
