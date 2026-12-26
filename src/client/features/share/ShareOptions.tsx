import { LIMITS } from '@shared/constants'
import { Field, Input, Switch } from '../../components/form'
import { t } from '../../lib/i18n'
import { CUSTOM_EXPIRY, KEEP_CURRENT_EXPIRY } from './share-form'

export function ShareOptions({ protectedLink, setProtectedLink, password, setPassword, expiry, setExpiry,
  date, setDate, hasPassword, expiresAt, busy }: {
  protectedLink: boolean; setProtectedLink: (value: boolean) => void
  password: string; setPassword: (value: string) => void
  expiry: string; setExpiry: (value: string) => void; date: string; setDate: (value: string) => void
  hasPassword: boolean; expiresAt: number | null; busy: boolean
}) {
  return <div className="space-y-4">
    <div className="flex items-center justify-between gap-4 py-1">
      <span className="text-[13px] font-medium">{t('common.access_passcode')}</span>
      <Switch checked={protectedLink} disabled={busy} onChange={setProtectedLink} label={t('common.access_passcode')} />
    </div>
    {protectedLink && <Field label={t('share.passcode')} hint={hasPassword ? t('share.leave_blank_to_keep_the_current_passcode') : undefined}>
      <Input type="password" value={password} disabled={busy} maxLength={LIMITS.passwordMaxLength}
        onChange={e => setPassword(e.target.value)} placeholder={hasPassword ? t('share.unchanged') : t('share.set_a_passcode')} autoComplete="new-password" />
    </Field>}
    <Field label={t('share.expiration')}>
      <select className="w-full rounded border border-[var(--border-default)] bg-[var(--bg-inset)] p-2"
        value={expiry} disabled={busy} onChange={e => setExpiry(e.target.value)}>
        {expiresAt && <option value={KEEP_CURRENT_EXPIRY}>{t('share.keep_current_expiration')}</option>}
        <option value="0">{t('share.never_expires')}</option>
        <option value="86400000">{t('share.1_day')}</option>
        <option value="604800000">{t('share.7_days')}</option>
        <option value="2592000000">{t('share.30_days')}</option>
        <option value={CUSTOM_EXPIRY}>{t('folders.share_custom_date')}</option>
      </select>
      {expiry === CUSTOM_EXPIRY && <Input type="datetime-local" value={date} disabled={busy} onChange={e => setDate(e.target.value)} />}
    </Field>
  </div>
}
