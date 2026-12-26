export interface SiteSettings {
  name: string
  description: string
  keywords: string
  noIndex: boolean
  logo: string
  shareFooter: string
  shareShowBrand: boolean
  shareLayout: 'comfortable' | 'wide'
  shareAccent: string
  loginIntro: string | null
  loginCaption: string | null
  loginFooter: string | null
  loginBackground: 'pattern' | 'solid' | 'gradient' | 'image'
  loginColor: string
  loginImage: string
}

export const DEFAULT_SITE_SETTINGS: SiteSettings = {
  name: 'Inkstone',
  description: 'A private, self-hosted Markdown notebook built on Cloudflare.',
  keywords: '',
  noIndex: false,
  logo: '',
  shareFooter: '',
  shareShowBrand: true,
  shareLayout: 'comfortable',
  shareAccent: '',
  loginIntro: null,
  loginCaption: null,
  loginFooter: null,
  loginBackground: 'pattern',
  loginColor: '#b5482e',
  loginImage: '',
}
