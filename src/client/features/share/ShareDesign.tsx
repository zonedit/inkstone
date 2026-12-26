import type { CSSProperties } from 'react'
import { useBranding } from '../../store/branding'
import { Logo } from '../../components/primitives'
import { t } from '../../lib/i18n'

export function useShareLayout() {
  const layout = useBranding(s => s.shareLayout)
  const accent = useBranding(s => s.shareAccent)
  return { container: layout === 'wide' ? 'max-w-[1200px]' : 'max-w-[860px]',
    style: accent ? { '--accent': accent } as CSSProperties : undefined }
}

export function ShareFooter({ name }: { name: string }) {
  const footer = useBranding(s => s.shareFooter)
  const showBrand = useBranding(s => s.shareShowBrand)
  if (!footer && !showBrand) return null
  return <footer className="mt-16 space-y-2 border-t border-[var(--border-subtle)] pt-6 text-center text-[11.5px] text-[var(--text-quaternary)]">
    {footer && <p className="whitespace-pre-wrap break-words">{footer}</p>}
    {showBrand && <a href="/" className="inline-flex items-center gap-1.5 hover:text-[var(--accent)]">
      <Logo size={12}/>{t('share.shared_via_site', { site: name })}</a>}
  </footer>
}
