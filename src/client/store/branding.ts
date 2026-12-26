import { create } from 'zustand'

export const useBranding = create<{ name: string; customLogo: boolean; refresh: () => Promise<void> }>((set) => ({
  name: 'Inkstone',
  customLogo: false,
  async refresh() {
    try {
      const response = await fetch('/site-branding', { cache: 'no-store' })
      if (!response.ok) return
      const branding = await response.json() as { name: string; customLogo: boolean }
      set(branding)
      if (!location.pathname.startsWith('/s/')) document.title = branding.name
    } catch { /* Keep the default branding while offline. */ }
  },
}))
