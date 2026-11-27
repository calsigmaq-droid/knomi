import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import http from 'node:http'
import https from 'node:https'
import { createGunzip, createInflate, createBrotliDecompress } from 'node:zlib'
import { Writable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import ipaddr from 'ipaddr.js'
import { load } from 'cheerio/slim'
import type { PublicPage, WebResult, WebTools } from './web-types.js'

const tidy = (text: string) => text.replace(/\s+/g, ' ').trim()
export function publicURL(raw: string, base?: string): URL {
  const url = new URL(raw, base)
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port)
    throw new Error('请选择公开的 HTTP 或 HTTPS 网页')
  const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '')
  if (isIP(host)) {
    if (ipaddr.process(host).range() !== 'unicast') throw new Error('Agent 仅可读取公开网页')
  } else if (!host.includes('.') || /(?:^|\.)(localhost|local|internal|test|invalid)$/i.test(host)) {
    throw new Error('Agent 仅可读取公开网页')
  }
  url.hash = ''
  return url
}
interface Resource {
  url: string
  type: string
  body: string
}
type Download = (url: URL, signal: AbortSignal) => Promise<Resource>

/** Connect to an address already checked by DNS, while preserving the original HTTP Host and TLS name. */
export const downloadPublic: Download = async (initial, caller) => {
  const signal = AbortSignal.any([caller, AbortSignal.timeout(12000)])
  let url = publicURL(initial.href)
  for (let hop = 0; hop <= 4; hop++) {
    signal.throwIfAborted()
    const host = url.hostname.replace(/^\[|\]$/g, '')
    const addresses = isIP(host) ? [{ address: host, family: isIP(host) }] : await lookup(host, { all: true })
    signal.throwIfAborted()
    if (!addresses.length || addresses.some((r) => ipaddr.process(r.address).range() !== 'unicast'))
      throw new Error('Agent 仅可读取公开网页')
    const address = addresses.find((r) => r.family === 4) ?? addresses[0]
    const result = await new Promise<http.IncomingMessage>((resolve, reject) => {
      const client = url.protocol === 'https:' ? https : http
      client
        .get(
          url,
          {
            agent: false,
            family: address.family,
            signal,
            lookup: (_hostname, _options, done) => done(null, address.address, address.family),
            headers: {
              'User-Agent': 'knomi/0.3 (public document reader)',
              Accept: 'text/html, application/rss+xml, application/xml, text/plain;q=0.9',
              'Accept-Encoding': 'gzip, deflate, br'
            }
          },
          resolve
        )
        .on('error', reject)
    })
    try {
      if ([301, 302, 303, 307, 308].includes(result.statusCode ?? 0) && result.headers.location) {
        url = publicURL(result.headers.location, url.href)
        continue
      }
      if (result.statusCode !== 200) throw new Error('HTTP ' + result.statusCode + ' · ' + url.hostname)
      const type = (result.headers['content-type'] ?? 'text/plain').toLowerCase()
      if (!/text\/|[+/](xml|json|xhtml)/.test(type)) throw new Error('网页阅读支持 HTML 或文本')
      const encoding = result.headers['content-encoding']
      const decoder =
        encoding === 'gzip'
          ? createGunzip()
          : encoding === 'br'
            ? createBrotliDecompress()
            : encoding === 'deflate'
              ? createInflate()
              : undefined
      const chunks: Buffer[] = []
      let size = 0
      const sink = new Writable({
        write(chunk: Buffer, _encoding, done) {
          size += chunk.length
          if (size > 4 * 1024 * 1024) {
            done(new Error('网页超过阅读大小上限'))
            return
          }
          chunks.push(chunk)
          done()
        }
      })
      if (decoder) await pipeline(result, decoder, sink, { signal })
      else await pipeline(result, sink, { signal })
      const charset = type.match(/charset=["']?([\w.-]+)/)?.[1] ?? 'utf-8'
      const bytes = Buffer.concat(chunks)
      let body: string
      try {
        body = new TextDecoder(charset).decode(bytes)
      } catch {
        body = bytes.toString('utf8')
      }
      return { url: url.href, type, body }
    } finally {
      result.destroy()
    }
  }
  throw new Error('网页重定向次数过多')
}

function destination(raw: string, base: string, unwrap = false) {
  try {
    let url = new URL(raw, base)
    if (unwrap && /(^|\.)duckduckgo\.com$/.test(url.hostname) && url.searchParams.has('uddg'))
      url = new URL(url.searchParams.get('uddg')!)
    return publicURL(url.href).href
  } catch {
    return ''
  }
}
export function searchResults(resource: Resource, provider: 'DuckDuckGo' | 'Bing'): WebResult[] {
  const $ = load(resource.body, { xmlMode: provider === 'Bing' })
  const results: WebResult[] = [],
    seen = new Set<string>()
  for (const el of $(provider === 'Bing' ? 'item' : '.result').toArray()) {
    const row = $(el),
      anchor = row.find('.result__a').first()
    const title = tidy(provider === 'Bing' ? row.find('title').text() : anchor.text())
    const raw = provider === 'Bing' ? row.find('link').text() : anchor.attr('href')
    const url = raw ? destination(raw, resource.url, true) : ''
    if (!url || !title || seen.has(url)) continue
    seen.add(url)
    results.push({
      title: title.slice(0, 240),
      url,
      snippet: tidy(row.find(provider === 'Bing' ? 'description' : '.result__snippet').text()).slice(0, 500)
    })
    if (results.length === 6) break
  }
  return results
}
function extractPage(resource: Resource): PublicPage {
  const $ = load(resource.body)
  const title = tidy($('title').first().text()) || new URL(resource.url).hostname
  $('script,style,noscript,template,svg,iframe,nav,footer,form,[hidden],[aria-hidden=true]').remove()
  const main = $('main,article,[role=main]').first()
  const content = main.length ? main : $('body').length ? $('body') : $.root().children()
  const links: PublicPage['links'] = [],
    seen = new Set<string>()
  for (const el of content.find('a[href]').toArray()) {
    const href = destination($(el).attr('href')!, resource.url),
      label = tidy($(el).text())
    if (href && label && !seen.has(href)) {
      links.push({ title: label.slice(0, 140), url: href })
      seen.add(href)
    }
    if (links.length === 25) break
  }
  content.find('p,li,br,div,section,h1,h2,h3,h4,pre,tr').append('\n')
  const text = resource.type.includes('text/plain')
    ? resource.body
    : content.text().split('\n').map(tidy).filter(Boolean).join('\n')
  if (!text.trim()) throw new Error('此网页未提供可读取的正文')
  return { url: resource.url, title: title.slice(0, 300), text: text.slice(0, 120000), links }
}
export class WebResearch implements WebTools {
  private page?: PublicPage
  constructor(
    private show?: (p: PublicPage) => void,
    private visibleURL?: () => string,
    private get: Download = downloadPublic
  ) {}
  async search(raw: string, signal: AbortSignal) {
    const q = raw.trim()
    if (!q || q.length > 400) throw new Error('搜索词须为 1 到 400 个字符')
    const providers = [
      ['DuckDuckGo', 'https://html.duckduckgo.com/html/'],
      ['Bing', 'https://www.bing.com/search']
    ] as const
    const failures: string[] = []
    for (const [provider, base] of providers) {
      const url = new URL(base)
      url.searchParams.set('q', q)
      if (provider === 'Bing') url.searchParams.set('format', 'rss')
      try {
        const results = searchResults(await this.get(url, signal), provider)
        if (results.length) return { provider, results }
        failures.push(provider + ' (0)')
      } catch (error) {
        signal.throwIfAborted()
        failures.push(provider + ' (' + (error as Error).message + ')')
      }
    }
    throw new Error('搜索未返回结果 · ' + failures.join(' / '))
  }
  async open(raw: string, signal: AbortSignal) {
    const page = extractPage(await this.get(publicURL(raw), signal))
    this.page = page
    this.show?.(page)
    return page
  }
  async read(offset: number, signal: AbortSignal) {
    const current = this.visibleURL?.()
    const page = this.page ?? (current ? await this.open(current, signal) : undefined)
    if (!page) throw new Error('请先打开要读取的网页')
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > page.text.length)
      throw new Error('无效的正文起始位置')
    const text = page.text.slice(offset, offset + 10000),
      end = offset + text.length
    return { title: page.title, url: page.url, text, offset, nextOffset: end < page.text.length ? end : null }
  }
}
