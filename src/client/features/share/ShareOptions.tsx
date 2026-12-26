import { LIMITS } from '@shared/constants'
import { Field, Input, Segmented, Switch } from '../../components/form'
import { Lock } from 'lucide-react'
import { t } from '../../lib/i18n'
import { CUSTOM_EXPIRY, KEEP_CURRENT_EXPIRY } from './share-form'

export function ShareOptions({ protectedLink, setProtectedLink, password, setPassword, expiry, setExpiry,
  date, setDate, hasPassword, expiresAt, busy, kind = 'note' }: {
  protectedLink: boolean; setProtectedLink: (value: boolean) => void
  password: string; setPassword: (value: string) => void
  expiry: string; setExpiry: (value: string) => void; date: string; setDate: (value: string) => void
  hasPassword: boolean; expiresAt: number | null; busy: boolean; kind?: 'note' | 'folder'
}) {
  return <div className="space-y-4">
    <div className="flex items-center justify-between gap-4 py-1">
      <div className="min-w-0">
        <div className="flex items-center gap-1.5 text-[13px] font-medium">
          <Lock size={12} className="text-[var(--text-tertiary)]"/>{t('common.access_passcode')}
        </div>
        <p className="mt-0.5 text-[11.5px] text-[var(--text-tertiary)]">
          {kind === 'folder' ? t('folders.share_passcode_description') : t('share.require_a_passcode_to_view_this_note')}
        </p>
      </div>
      <Switch checked={protectedLink} disabled={busy} onChange={setProtectedLink} label={t('common.access_passcode')} />
    </div>
    {protectedLink && <Field label={t('share.passcode')} hint={hasPassword ? t('share.leave_blank_to_keep_the_current_passcode') : undefined}>
      <Input type="password" value={password} disabled={busy} maxLength={LIMITS.passwordMaxLength}
        onChange={e => setPassword(e.target.value)} placeholder={hasPassword ? t('share.unchanged') : t('share.set_a_passcode')} autoComplete="new-password" />
    </Field>}
    <Field label={t('share.expiration')}>
      <div>
        <Segmented value={expiry} disabled={busy} onChange={setExpiry} label={t('share.expiration')} className="flex-wrap" options={[
          ...(expiresAt ? [{ value: KEEP_CURRENT_EXPIRY, label: t('share.keep_current_expiration') }] : []),
          { value: '0', label: t('share.never_expires') },
          { value: '86400000', label: t('share.1_day') },
          { value: '604800000', label: t('share.7_days') },
          { value: '2592000000', label: t('share.30_days') },
          { value: CUSTOM_EXPIRY, label: t('folders.share_custom_date') },
        ]} />
      </div>
      {expiry === CUSTOM_EXPIRY && <Input type="datetime-local" value={date} disabled={busy} onChange={e => setDate(e.target.value)} />}
    </Field>
  </div>
}
