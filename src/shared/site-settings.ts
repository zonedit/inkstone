export interface SiteSettings {
  name: string
  description: string
  keywords: string
  noIndex: boolean
  logo: string
}

export const DEFAULT_SITE_SETTINGS: SiteSettings = {
  name: 'Inkstone',
  description: 'A private, self-hosted Markdown notebook built on Cloudflare.',
  keywords: '',
  noIndex: false,
  logo: '',
}
