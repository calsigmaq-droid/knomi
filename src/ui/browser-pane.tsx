import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, ArrowUpRight, Globe, RefreshCw, X } from 'lucide-react'
import type { BrowserAction, BrowserState, PublicPage } from '../web-types.js'
import { IconButton } from './controls.js'
import { useText } from './language.js'
const blank: BrowserState = { url: '', title: '', error: '', loading: false, back: false, forward: false }
export function BrowserPane({
  page,
  setPage,
  covered,
  close,
  report,
  zoom
}: {
  page?: PublicPage
  setPage: (p?: PublicPage) => void
  covered: boolean
  close: () => void
  report: (s: string) => void
  zoom: number
}) {
  const ui = useText(),
    surface = useRef<HTMLDivElement>(null),
    input = useRef<HTMLInputElement>(null)
  const [status, setStatus] = useState(blank),
    [address, setAddress] = useState(page?.url ?? '')
  useEffect(() => {
    let mounted = true
    void window.knomi.browser({ type: 'state' }).then((s) => {
      if (mounted) setStatus(s)
    })
    const off = window.knomi.subscribe((e) => {
      if (e.kind === 'browserStatus') setStatus(e.state)
    })
    return () => {
      mounted = false
      off()
    }
  }, [])
  useEffect(() => {
    if (document.activeElement !== input.current || page) setAddress(page?.url || status.url)
  }, [status.url, page])
  useLayoutEffect(() => {
    const el = surface.current
    const send = () => {
      if (!el || covered || page) {
        window.knomi.browserBounds(null)
        return
      }
      const { x, y, width, height } = el.getBoundingClientRect()
      window.knomi.browserBounds({ x, y, width, height })
    }
    send()
    const observer = new ResizeObserver(send)
    if (el) {
      observer.observe(el)
      observer.observe(document.body)
      if (el.parentElement) observer.observe(el.parentElement)
    }
    window.addEventListener('resize', send)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', send)
      window.knomi.browserBounds(null)
    }
  }, [covered, page, zoom])
  const action = async (a: BrowserAction) => {
    try {
      setPage(undefined)
      setStatus(await window.knomi.browser(a))
    } catch (e) {
      report((e as Error).message)
    }
  }
  return (
    <section className="inspector browser-inspector" aria-label={ui('浏览器')}>
      <header className="spread">
        <h2>
          <Globe />
          {ui('浏览器')}
        </h2>
        <IconButton label={ui('收起浏览器')} onClick={close}>
          <X />
        </IconButton>
      </header>
      <form
        className="address-bar"
        aria-label={ui('浏览器导航')}
        onSubmit={(e) => {
          e.preventDefault()
          input.current?.blur()
          void action({ type: 'go', url: address })
        }}
      >
        <IconButton
          type="button"
          label={ui('后退')}
          disabled={!!page || !status.back}
          onClick={() => void action({ type: 'back' })}
        >
          <ArrowLeft />
        </IconButton>
        <IconButton
          type="button"
          label={ui('前进')}
          disabled={!!page || !status.forward}
          onClick={() => void action({ type: 'forward' })}
        >
          <ArrowRight />
        </IconButton>
        <IconButton
          type="button"
          label={ui('刷新')}
          disabled={!!page || !status.url}
          onClick={() => void action({ type: 'reload' })}
        >
          <RefreshCw />
        </IconButton>
        <input
          ref={input}
          aria-label={ui('网址')}
          placeholder={ui('输入网址')}
          value={address}
          onChange={(e) => setAddress(e.target.value)}
        />
        <IconButton type="submit" label={ui('前往')} disabled={!address.trim()}>
          <ArrowUpRight />
        </IconButton>
      </form>
      {status.error && !page && (
        <p role="status" className="browser-error">
          {status.error}
        </p>
      )}
      {page ? (
        <article className="reader-page">
          <div className="spread">
            <small>{ui('网页正文')}</small>
            <button className="text-button" onClick={() => void action({ type: 'go', url: page.url })}>
              {ui('打开交互网页')}
              <ArrowUpRight size={14} />
            </button>
          </div>
          <h2>{page.title}</h2>
          <pre>{page.text}</pre>
          {page.links.length > 0 && (
            <details>
              <summary>{ui('来源链接')}</summary>
              {page.links.map((l) => (
                <button key={l.url} onClick={() => void action({ type: 'go', url: l.url })}>
                  {l.title}
                </button>
              ))}
            </details>
          )}
        </article>
      ) : (
        <div ref={surface} className="browser-surface" />
      )}
    </section>
  )
}
