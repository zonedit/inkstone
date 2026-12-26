import { useEffect, useState } from 'react'
import type { FolderShareInfo } from '@shared/folder-share'
import { Modal, confirm } from '../../components/overlay'
import { Button } from '../../components/primitives'
import { api } from '../../lib/api'
import { t } from '../../lib/i18n'

export function FolderSharePanel({ id, name, onClose }: { id: string; name: string; onClose: () => void }) {
  const [share, setShare] = useState<FolderShareInfo | null | undefined>()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  useEffect(() => {
    let active = true
    void api.folderShare.get(id).then(r => { if (active) setShare(r.share) }).catch(e => { if (active) setMessage(String(e)) })
    return () => { active = false }
  }, [id])
  const run = async (action: () => Promise<void>) => {
    if (busy) return
    setBusy(true); setMessage('')
    try { await action() } catch (e) { setMessage(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false) }
  }
  return <Modal open onClose={onClose} title={t('folders.share_title')} description={name} width={480}>
    <div className="space-y-3 text-[13px]">
      <p>{t('folders.share_warning')}</p>
      {share && <input readOnly value={share.url} aria-label={t('share.public_link')} className="w-full rounded border border-[var(--border-default)] bg-[var(--bg-inset)] p-2" />}
      {share && <Button variant="secondary" disabled={busy} onClick={() => void run(async () => {
        await navigator.clipboard.writeText(share.url); setMessage(t('common.copied'))
      })}>{t('common.copy')}</Button>}
      {share ? <Button variant="danger" disabled={busy} onClick={() => void run(async () => {
        if (!await confirm({ title: t('share.revoke_this_public_link'), description: t('share.anyone_who_gets_the_link_will_immediately_lose_access'), confirmLabel: t('share.revoke_link'), tone: 'danger' })) return
        await api.folderShare.remove(id); setShare(null)
      })}>{t('share.revoke_link')}</Button> :
        <Button disabled={busy || share === undefined} onClick={() => void run(async () => {
          setShare((await api.folderShare.create(id)).share)
        })}>{t('share.generate_public_link')}</Button>}
      {message && <p role="status">{message}</p>}
    </div>
  </Modal>
}
