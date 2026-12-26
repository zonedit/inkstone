import { useEffect, useState } from 'react'
import type { AccessPolicy, ManagedUser } from '@shared/access'
import { Input } from '../../components/form'
import { Button } from '../../components/primitives'
import { api } from '../../lib/api'
import { t } from '../../lib/i18n'
import { AccessEditor } from './AccessEditor'

export function UsersSettings() {
  const [users, setUsers] = useState<ManagedUser[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [policy, setPolicy] = useState<AccessPolicy>({ mode: 'all' })
  const [password, setPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [username, setUsername] = useState('')
  const [message, setMessage] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [audit, setAudit] = useState<Array<{ action: string; created_at: number }>>([])
  const [busy, setBusy] = useState(false)
  const load = async () => { setUsers((await api.users.list()).users) }
  useEffect(() => { void load().catch(e => setMessage(String(e))) }, [])
  const run = async (fn: () => Promise<unknown>) => {
    if (busy) return
    setBusy(true)
    try { await fn(); await load(); setPassword(''); setNewPassword(''); setMessage(t('access.saved')) }
    catch (e) { setMessage(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false) }
  }
  const user = users.find(u => u.id === selected)
  return <div className="space-y-4 text-[13px]">
    <p>{t('access.users_desc')}</p>
    {message && <p role="status">{message}</p>}
    <Input placeholder={t('access.current_password')} type="password" autoComplete="current-password"
      value={password} onChange={e => setPassword(e.target.value)} />
    <div className="space-y-2 rounded border border-[var(--border-default)] p-3">
      <Input placeholder={t('access.username')} value={username} onChange={e => setUsername(e.target.value)} />
      <Input placeholder={t('access.new_password')} type="password" autoComplete="new-password" value={newPassword} onChange={e => setNewPassword(e.target.value)} />
      <Button disabled={busy || !password || !username || !newPassword} onClick={() => void run(async () => {
        await api.users.create(username, newPassword, password); setUsername('')
      })}>{t('access.create_user')}</Button>
    </div>
    {users.map(u => <div key={u.id} className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-2">
      <span>{u.username} · {u.role} {u.disabled ? '· ' + t('access.disabled') : ''}</span>
      {u.role !== 'owner' && <Button size="sm" variant="secondary" onClick={() => { setSelected(u.id); setPolicy(u.policy); setNewPassword(''); setDisplayName(u.name); setAudit([]) }}>
        {t('access.manage')}
      </Button>}
    </div>)}
    {user && <div className="space-y-3 rounded border border-[var(--border-default)] p-3">
      <strong>{user.username}</strong>
      <Input placeholder={t('access.display_name')} value={displayName} onChange={e => setDisplayName(e.target.value)} />
      <Button variant="secondary" disabled={busy || !password || !displayName}
        onClick={() => void run(() => api.users.update(user.id, displayName, password))}>{t('access.save_name')}</Button>
      <p>{t('access.id_help')}</p>
      <AccessEditor value={policy} onChange={setPolicy} />
      <Button disabled={busy || !password} onClick={() => void run(async () => {
        await api.users.permissions(user.id, policy, user.version, password)
      })}>{t('access.save')}</Button>
      <Input placeholder={t('access.new_password')} type="password" autoComplete="new-password" value={newPassword} onChange={e => setNewPassword(e.target.value)} />
      <Button variant="secondary" disabled={busy || !password || !newPassword}
        onClick={() => void run(() => api.users.reset(user.id, newPassword, password))}>{t('access.reset')}</Button>
      <Button variant="danger" disabled={busy || !password}
        onClick={() => void run(() => api.users.status(user.id, !user.disabled, password))}>
        {user.disabled ? t('access.enable') : t('access.disable')}
      </Button>
      <Button variant="ghost" onClick={() => {
        void api.users.audit(user.id).then(result => setAudit(result.records)).catch(e => setMessage(String(e)))
      }}>{t('access.audit')}</Button>
      {audit.map((entry, index) => <p key={index}>{new Date(entry.created_at).toLocaleString()} · {entry.action}</p>)}
    </div>}
  </div>
}
