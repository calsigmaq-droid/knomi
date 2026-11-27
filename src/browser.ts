import { BrowserWindow, WebContentsView, session } from 'electron'
import type { BrowserAction, BrowserState, DockBounds } from './web-types.js'
export function browserURL(raw: string) {
  const value = raw.trim()
  const url = new URL(
    /^[a-z][a-z\d+.-]*:\/\//i.test(value)
      ? value
      : /^[\w.-]+:\d+(?:\/|$)/.test(value)
        ? 'http://' + value
        : /^[a-z][a-z\d+.-]*:/i.test(value)
          ? value
          : 'https://' + value
  )
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password)
    throw new Error('请输入 HTTP 或 HTTPS 地址')
  return url.href
}
const blank: BrowserState = { url: '', title: '', back: false, forward: false, loading: false, error: '' }
export class DockBrowser {
  private guest?: WebContentsView
  private host?: BrowserWindow
  private rect: DockBounds | null = null
  private readerURL = ''
  private error = ''
  private partition = 'knomi-browser'
  constructor(private changed: (s: BrowserState) => void,private shortcuts?:(wc:Electron.WebContents)=>void) {}
  updateZoom(){
    const wc=this.guest?.webContents
    if(!wc||wc.isDestroyed()||!this.host||this.host.isDestroyed())return
    wc.setZoomFactor(this.host.webContents.getZoomFactor())
    this.bounds(this.rect)
  }
  attach(host: BrowserWindow) {
    this.reset()
    this.host = host
  }
  reset(owner?: string) {
    if (this.guest && !this.guest.webContents.isDestroyed()) {
      if (this.host && !this.host.isDestroyed()) this.host.contentView.removeChildView(this.guest)
      this.guest.webContents.close()
    }
    this.guest = undefined
    this.rect = null
    this.readerURL = ''
    this.error = ''
    if (owner) this.partition = 'knomi-browser-' + owner
  }
  currentURL() {
    return this.readerURL || this.state().url
  }
  showReader(url: string) {
    this.readerURL = url
    this.bounds(null)
  }
  state(): BrowserState {
    const wc = this.guest?.webContents
    if (!wc || wc.isDestroyed()) return { ...blank }
    return {
      url: wc.getURL(),
      title: wc.getTitle(),
      back: wc.navigationHistory.canGoBack(),
      forward: wc.navigationHistory.canGoForward(),
      loading: wc.isLoadingMainFrame(),
      error: this.error
    }
  }
  bounds(rect: DockBounds | null) {
    this.rect = rect
    if (!this.guest || !this.host || this.host.isDestroyed()) return
    if (!rect || this.readerURL) {
      this.guest.setVisible(false)
      return
    }
    const [maxW, maxH] = this.host.getContentSize(),
      zoom = this.host.webContents.getZoomFactor()
    const x = Math.max(0, Math.round(rect.x * zoom)),
      y = Math.max(0, Math.round(rect.y * zoom))
    const width = Math.min(maxW - x, Math.round(rect.width * zoom)),
      height = Math.min(maxH - y, Math.round(rect.height * zoom))
    if (![x, y, width, height].every(Number.isFinite) || width < 1 || height < 1) {
      this.guest.setVisible(false)
      return
    }
    this.guest.setBounds({ x, y, width, height })
    this.guest.setVisible(true)
  }
  private ensure() {
    if (this.guest) return this.guest.webContents
    if (!this.host || this.host.isDestroyed()) throw new Error('浏览器窗口未就绪')
    const sandbox = session.fromPartition(this.partition)
    sandbox.setPermissionCheckHandler(() => false)
    sandbox.setPermissionRequestHandler((_w, _p, cb) => cb(false))
    if (!sandbox.listenerCount('will-download')) sandbox.on('will-download', (e) => e.preventDefault())
    this.guest = new WebContentsView({
      webPreferences: { session: sandbox, sandbox: true, contextIsolation: true, nodeIntegration: false }
    })
    this.guest.setVisible(false)
    this.host.contentView.addChildView(this.guest)
    const wc = this.guest.webContents
    this.shortcuts?.(wc)
    wc.on('dom-ready',()=>this.updateZoom())
    const publish = () => {
      if (!wc.isDestroyed() && this.guest?.webContents === wc) this.changed(this.state())
    }
    const guard = (e: { url: string; preventDefault(): void }) => {
      try {
        browserURL(e.url)
      } catch {
        e.preventDefault()
      }
    }
    wc.on('will-navigate', guard)
    wc.on('will-redirect', guard)
    wc.setWindowOpenHandler(({ url }) => {
      void this.action({ type: 'go', url }).catch(() => {})
      return { action: 'deny' }
    })
    wc.on('did-start-loading', publish)
    wc.on('did-stop-loading', publish)
    wc.on('did-navigate', publish)
    wc.on('did-navigate-in-page', publish)
    wc.on('page-title-updated', publish)
    wc.on('did-fail-load', (_e, code, reason, _u, main) => {
      if (main && code !== -3) {
        this.error = reason
        publish()
      }
    })
    this.bounds(this.rect)
    return wc
  }
  async action(action: BrowserAction): Promise<BrowserState> {
    if (action.type === 'state') return this.state()
    if (action.type === 'reset') {
      this.reset()
      this.changed(this.state())
      return this.state()
    }
    this.readerURL = ''
    this.error = ''
    const wc = this.ensure()
    if (action.type === 'go') await wc.loadURL(browserURL(action.url))
    else if (action.type === 'back' && wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack()
    else if (action.type === 'forward' && wc.navigationHistory.canGoForward())
      wc.navigationHistory.goForward()
    else if (action.type === 'reload') wc.reload()
    return this.state()
  }
}
