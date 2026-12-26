import { useEffect, useState } from 'react'
import { DEFAULT_SITE_SETTINGS, type SiteSettings } from '@shared/site-settings'
import { Input } from '../../components/form'
import { Button } from '../../components/primitives'
import { api } from '../../lib/api'
import { t } from '../../lib/i18n'
import { useBranding } from '../../store/branding'

export function SiteSettingsPage() {
  const [settings, setSettings] = useState<SiteSettings | null>(null)
  const [password, setPassword] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    void api.siteSettings.get().then(setSettings).catch(e => setMessage(String(e)))
  }, [])
  const patch = (value: Partial<SiteSettings>) => setSettings(current => current && ({ ...current, ...value }))
  if (!settings) return <p role="status">{message || t('common.loading')}</p>
  return <form className="space-y-4 text-[13px]" onSubmit={event => {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    void api.siteSettings.save(settings, password).then(async result => {
      setSettings(result)
      setPassword('')
      await useBranding.getState().refresh()
      setMessage(t('site.saved'))
    }).catch(e => setMessage(e instanceof Error ? e.message : String(e))).finally(() => setBusy(false))
  }}>
    <label className="block space-y-1"><span>{t('site.name')}</span>
      <Input required maxLength={80} value={settings.name} onChange={e => patch({ name: e.target.value })} />
    </label>
    <label className="block space-y-1"><span>{t('site.logo')}</span>
      <input type="file" accept="image/png,image/jpeg,image/webp" onChange={event => {
        const file = event.target.files?.[0]
        if (!file) return
        if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 130000) {
          setMessage(t('site.logo_limit')); event.target.value = ''; return
        }
        const reader = new FileReader()
        reader.onload = () => { if (typeof reader.result === 'string') patch({ logo: reader.result }) }
        reader.onerror = () => setMessage(t('site.logo_limit'))
        reader.readAsDataURL(file)
      }} />
    </label>
    <p>{t('site.logo_limit')}</p>
    {settings.logo && <div className="flex items-center gap-3">
      <img src={settings.logo} alt="" className="size-12 object-contain" />
      <Button type="button" variant="secondary" onClick={() => patch({ logo: '' })}>{t('site.default_logo')}</Button>
    </div>}
    <label className="block space-y-1"><span>{t('site.description')}</span>
      <Input maxLength={300} value={settings.description} onChange={e => patch({ description: e.target.value })} />
    </label>
    <label className="block space-y-1"><span>{t('site.keywords')}</span>
      <Input maxLength={300} value={settings.keywords} onChange={e => patch({ keywords: e.target.value })} />
    </label>
    <label className="flex items-center gap-2">
      <input type="checkbox" checked={settings.noIndex} onChange={e => patch({ noIndex: e.target.checked })} />
      {t('site.noindex')}
    </label>
    <p className="text-[var(--text-tertiary)]">{t('site.noindex_help')}</p>
    <label className="block space-y-1"><span>{t('access.current_password')}</span>
      <Input required type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} />
    </label>
    <div className="flex gap-2">
      <Button type="submit" disabled={busy || !password}>{t('site.save')}</Button>
      <Button type="button" variant="secondary" onClick={() => setSettings({ ...DEFAULT_SITE_SETTINGS })}>{t('site.defaults')}</Button>
    </div>
    {message && <p role="status">{message}</p>}
  </form>
}
