import { useEffect, useState } from 'react'
import type { FolderShareInfo } from '@shared/folder-share'
import { LIMITS } from '@shared/constants'
import { Modal, confirm } from '../../components/overlay'
import { Button } from '../../components/primitives'
import { api } from '../../lib/api'
import { t } from '../../lib/i18n'
import { fullTime } from '../../lib/time'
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
      onChanged?.()
      setMessage(t('access.saved'))
    })
  }
  return <Modal open onClose={onClose} title={t('folders.share_title')} description={name} width={480}>
    <div className="space-y-4 text-[13px]">
      <p>{t('folders.share_warning')}</p>
      {share && <div className="space-y-2 rounded border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-3">
        <input readOnly value={share.url} aria-label={t('share.public_link')} className="w-full bg-transparent p-1" />
        <Button size="sm" variant="secondary" disabled={busy} onClick={() => void run(async () => {
          await navigator.clipboard.writeText(share.url); setMessage(t('common.copied'))
        })}>{t('common.copy')}</Button>
        <p className="text-[var(--text-tertiary)]">{share.expiresAt
          ? t('share.expires_value0', { value0: fullTime(share.expiresAt) }) : t('share.never_expires')}</p>
      </div>}
      <ShareOptions protectedLink={protectedLink} setProtectedLink={setProtectedLink}
        password={password} setPassword={setPassword} expiry={expiry} setExpiry={setExpiry}
        date={date} setDate={setDate} hasPassword={Boolean(share?.hasPassword)}
        expiresAt={share?.expiresAt ?? null} busy={busy} />
      <div className="flex flex-wrap gap-2">
        {share && <Button variant="danger" disabled={busy} onClick={() => void run(async () => {
          if (!await confirm({ title: t('share.revoke_this_public_link'), description: t('share.anyone_who_gets_the_link_will_immediately_lose_access'), confirmLabel: t('share.revoke_link'), tone: 'danger' })) return
          await api.folderShare.remove(id); setShare(null); setProtectedLink(false); setPassword(''); setExpiry('0'); onChanged?.()
        })}>{t('share.revoke_link')}</Button>}
        <Button disabled={busy || share === undefined} onClick={() => void save()}>
          {share ? t('share.update_settings') : t('share.generate_public_link')}
        </Button>
      </div>
      {message && <p role="status">{message}</p>}
    </div>
  </Modal>
}
