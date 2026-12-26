import { create } from 'zustand'
import { DEFAULT_SITE_SETTINGS, type SiteSettings } from '@shared/site-settings'

type ShareDesign = Pick<SiteSettings, 'shareFooter' | 'shareShowBrand' | 'shareLayout' | 'shareAccent'>
export const useBranding = create<ShareDesign & { name: string; customLogo: boolean; refresh: () => Promise<void> }>((set) => ({
  shareFooter: DEFAULT_SITE_SETTINGS.shareFooter,
  shareShowBrand: DEFAULT_SITE_SETTINGS.shareShowBrand,
  shareLayout: DEFAULT_SITE_SETTINGS.shareLayout,
  shareAccent: DEFAULT_SITE_SETTINGS.shareAccent,
  name: 'Inkstone',
  customLogo: false,
  async refresh() {
    try {
      const response = await fetch('/site-branding', { cache: 'no-store' })
      if (!response.ok) return
      const branding = await response.json() as ShareDesign & { name: string; customLogo: boolean }
      set(branding)
      if (!location.pathname.startsWith('/s/')) document.title = branding.name
    } catch { /* Keep the default branding while offline. */ }
  },
}))
