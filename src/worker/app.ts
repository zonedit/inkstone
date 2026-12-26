import { siteSettingsRoutes } from './routes/site-settings'
import { getSiteSettings } from './lib/site-settings'
import { folderShareManageRoutes, folderSharePublicRoutes } from './routes/folder-shares'
import { enforceWebAccess } from './permissions/web'
import { usersRoutes } from './routes/users'
import { Hono } from 'hono'
import { initializeDatabase } from './db/schema'
import { ApiError, errorResponse } from './lib/errors'
import { loadSession, requireClientHeader } from './middleware/auth'
import { authRoutes } from './routes/auth'
import { totpRoutes } from './routes/totp'
import { notesRoutes } from './routes/notes'
import { foldersRoutes } from './routes/folders'
import { tagsRoutes } from './routes/tags'
import { searchRoutes } from './routes/search'
import { syncRoutes } from './routes/sync'
import { filesRoutes } from './routes/files'
import { avatarRoutes } from './routes/avatars'
import { backupRoutes } from './routes/backup'
import { settingsRoutes } from './routes/settings'
import { shareManageRoutes, sharePageRoutes, shareRoutes } from './routes/share'
import { transferRoutes } from './routes/transfer'
import { updateRoutes } from './routes/update'
import { mcpAuthorizeRoutes } from './routes/mcp-authorize'
import { mcpSettingsRoutes } from './routes/mcp-settings'
import type { AppBindings } from './env'
import { selectAttachmentStorage } from './attachments/backend'

export function createApp() {
  const app = new Hono<AppBindings>()

  app.onError((err, c) => errorResponse(c, err))
  app.use('*', async (c, next) => {
    await next()
    const isHttps = new URL(c.req.url).protocol === 'https:'
    const imageSchemes = isHttps ? 'https:' : 'https: http:'
    const formAction = authorizationFormAction(c.req.url, c.res)
    c.header('X-Content-Type-Options', 'nosniff')
    c.header('X-Frame-Options', 'DENY')
    c.header('Referrer-Policy', 'strict-origin-when-cross-origin')
    c.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()')
    c.header(
      'Content-Security-Policy',
        "default-src 'self'; base-uri 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; " +
        `img-src 'self' data: blob: ${imageSchemes}; font-src 'self' data:; connect-src 'self'; worker-src 'self' blob:; ` +
        `manifest-src 'self'; media-src 'self' blob:; form-action ${formAction}; frame-src 'none'; ` +
        "frame-ancestors 'none'; object-src 'none'",
    )
    if (isHttps) {
      c.header('Strict-Transport-Security', 'max-age=31536000')
    }
    if (c.req.path.startsWith('/api/') && !c.res.headers.has('Cache-Control')) {
      c.header('Cache-Control', 'no-store')
    }
  })


  app.use('/api/*', requireClientHeader)
  app.use('/api/*', async (c, next) => {
    c.set('database', await initializeDatabase(c.env))
    await next()
  })
  app.use('/s/*', async (c, next) => {
    c.set('database', await initializeDatabase(c.env))
    await next()
  })
  app.use('/f/*', async (c, next) => {
    c.set('database', await initializeDatabase(c.env))
    await next()
  })
  app.use('/authorize', async (c, next) => {
    c.set('database', await initializeDatabase(c.env))
    await next()
  })

  app.use('/api/*', loadSession)
  app.use('/authorize', loadSession)
  app.use('/api/*', enforceWebAccess)

  app.get('/api/health', async (c) => {
    const database = c.get('database')
    if (!c.get('userId')) return c.json({ ok: true })
    return c.json({
      ok: true,
      database: 'ready',
      fts: database.ftsEnabled,
      r2: Boolean(c.env.FILES),
      kv: Boolean(c.env.FILES_KV),
      attachmentStorage: selectAttachmentStorage(c.env),
      realtime: Boolean(c.env.SYNC_HUB),
      credentialVault: Boolean(c.env.CREDENTIAL_VAULT),
      mcp: Boolean(c.env.OAUTH_KV),
      time: Date.now(),
    })
  })

  app.route('/api/auth/totp', totpRoutes)
  app.route('/api/auth', authRoutes)
  app.route('/api/notes', notesRoutes)
  app.route('/api/folders', foldersRoutes)
  app.route('/api/tags', tagsRoutes)
  app.route('/api', searchRoutes)
  app.route('/api/sync', syncRoutes)
  app.route('/api/files', filesRoutes)
  app.route('/api/avatars', avatarRoutes)
  app.route('/api/backup', backupRoutes)
  app.route('/api/site-settings', siteSettingsRoutes)
  app.route('/api/settings', settingsRoutes)
  app.route('/api/update', updateRoutes)
  app.route('/api/mcp', mcpSettingsRoutes)
  app.route('/api/users', usersRoutes)
  app.route('/api/share', shareManageRoutes)
  app.route('/api/folder-shares', folderShareManageRoutes)
  app.route('/api/public/folders', folderSharePublicRoutes)
  app.route('/api/public', shareRoutes)
  app.route('/api', transferRoutes)

  app.all('/api/*', () => {
    throw ApiError.notFound('API endpoint not found')
  })


  app.route('/s', sharePageRoutes)
  app.get('/f/:slug', async c => {
    const shell = await c.env.ASSETS.fetch(new Request(new URL('/index.html', c.req.url)))
    if (!shell.ok) return shell
    const site = await getSiteSettings(c.env.DB)
    const headers = new Headers(shell.headers)
    headers.delete('Content-Length')
    headers.delete('ETag')
    headers.set('Cache-Control', 'no-store')
    headers.set('X-Robots-Tag', 'noindex, nofollow')
    const rewrite = new HTMLRewriter()
      .on('title', { element(el) { el.setInnerContent(site.name) } })
      .on('head', { element(el) { el.append('<meta name="robots" content="noindex, nofollow">', { html: true }) } })
    if (site.logo) rewrite.on('link[rel="icon"], link[rel="apple-touch-icon"]', {
      element(el) { el.setAttribute('href', '/site-logo') },
    })
    return rewrite.transform(new Response(shell.body, { status: shell.status, headers }))
  })
  app.route('/', mcpAuthorizeRoutes)


  app.get('/robots.txt', async c => {
    await initializeDatabase(c.env)
    const site = await getSiteSettings(c.env.DB)
    return c.text(site.noIndex ? 'User-agent: *\nDisallow: /\n' : 'User-agent: *\nAllow: /\n', 200, { 'Cache-Control': 'no-store' })
  })
  app.get('/site-branding', async c => {
    await initializeDatabase(c.env)
    const site = await getSiteSettings(c.env.DB)
    const { shareFooter, shareShowBrand, shareLayout, shareAccent, loginIntro, loginCaption, loginFooter, loginBackground, loginColor } = site
    return c.json({ name: site.name, customLogo: Boolean(site.logo), shareFooter, shareShowBrand, shareLayout, shareAccent,
      loginIntro, loginCaption, loginFooter, loginBackground, loginColor }, 200, { 'Cache-Control': 'no-store' })
  })
  app.get('/site-login-background', async c => {
    await initializeDatabase(c.env)
    const site = await getSiteSettings(c.env.DB)
    const match = /^data:(image\/(?:png|jpeg|webp));base64,(.+)$/.exec(site.loginImage)
    if (!match) return c.notFound()
    return new Response(Uint8Array.from(atob(match[2]!), ch => ch.charCodeAt(0)), {
      headers: { 'Content-Type': match[1]!, 'Cache-Control': 'no-store' },
    })
  })
  app.get('/site-logo', async c => {
    await initializeDatabase(c.env)
    const site = await getSiteSettings(c.env.DB)
    if (!site.logo) return c.env.ASSETS.fetch(new Request(new URL('/inkstone-logo.svg', c.req.url)))
    const match = /^data:(image\/(?:png|jpeg|webp));base64,(.+)$/.exec(site.logo)
    if (!match) return c.notFound()
    return new Response(Uint8Array.from(atob(match[2]!), ch => ch.charCodeAt(0)), {
      headers: { 'Content-Type': match[1]!, 'Cache-Control': 'no-store' },
    })
  })
  app.get('/manifest.webmanifest', async c => {
    await initializeDatabase(c.env)
    const site = await getSiteSettings(c.env.DB)
    const original = await c.env.ASSETS.fetch(c.req.raw)
    if (!original.ok) return original
    const manifest = await original.json<Record<string, unknown>>()
    manifest.name = site.name
    manifest.short_name = site.name
    manifest.description = site.description
    if (site.logo) manifest.icons = [{ src: '/site-logo', sizes: 'any', type: site.logo.slice(5, site.logo.indexOf(';')) }]
    return c.json(manifest, 200, { 'Content-Type': 'application/manifest+json', 'Cache-Control': 'no-store' })
  })
  app.all('*', async c => {
    const response = await c.env.ASSETS.fetch(c.req.raw)
    if (!response.headers.get('Content-Type')?.includes('text/html')) return response
    await initializeDatabase(c.env)
    const site = await getSiteSettings(c.env.DB)
    const headers = new Headers(response.headers)
    headers.delete('Content-Length')
    headers.delete('ETag')
    headers.set('Cache-Control', 'no-store')
    if (site.noIndex) headers.set('X-Robots-Tag', 'noindex, nofollow')
    const rewriter = new HTMLRewriter()
      .on('title', { element(el) { el.setInnerContent(site.name) } })
      .on('meta[name="description"]', { element(el) { el.setAttribute('content', site.description) } })
      .on('meta[name="apple-mobile-web-app-title"]', { element(el) { el.setAttribute('content', site.name) } })
      .on('head', { element(el) {
        const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        if (site.keywords) el.append('<meta name="keywords" content="' + escape(site.keywords) + '">', { html: true })
        if (site.noIndex) el.append('<meta name="robots" content="noindex, nofollow">', { html: true })
      } })
    if (site.logo) rewriter.on('link[rel="icon"], link[rel="apple-touch-icon"]', {
      element(el) { el.setAttribute('href', '/site-logo') },
    })
    return rewriter.transform(new Response(response.body, { status: response.status, statusText: response.statusText, headers }))
  })

  return app
}

function authorizationFormAction(requestUrl: string, response: Response): string {
  const sources = ["'self'"]
  const url = new URL(requestUrl)
  if (url.pathname !== '/authorize' || response.status !== 200 ||
      !response.headers.get('Content-Type')?.includes('text/html')) {
    return sources.join(' ')
  }
  const redirectUri = url.searchParams.get('redirect_uri')
  if (!redirectUri) return sources.join(' ')
  try {
    const callback = new URL(redirectUri)
    if ((callback.protocol === 'http:' || callback.protocol === 'https:') && callback.origin !== url.origin) {
      sources.push(callback.origin)
    }
  } catch {
  }
  return sources.join(' ')
}
