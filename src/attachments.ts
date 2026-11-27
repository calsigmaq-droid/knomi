import { randomUUID } from 'node:crypto'
import { lstat, readFile, readdir, realpath } from 'node:fs/promises'
import { basename, join, relative, isAbsolute, sep } from 'node:path'
import type { Attachment } from './features.js'
export const fileLimit = 4 * 1024 * 1024,
  totalLimit = 12 * 1024 * 1024
const omit = (s: string) =>
  ['.git', 'node_modules', 'dist', 'release', '.knomi'].includes(s) || /^\.env(?:\.|$)/.test(s)
function imageMime(b: Buffer) {
  if (b.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'image/png'
  if (b[0] === 255 && b[1] === 216 && b[2] === 255) return 'image/jpeg'
  if (/^GIF8[79]a/.test(b.subarray(0, 6).toString())) return 'image/gif'
  if (b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP') return 'image/webp'
}
export function fromBytes(name: string, bytes: Uint8Array): Attachment {
  if (bytes.byteLength > fileLimit) throw new Error('单个附件上限 4 MiB')
  const b = Buffer.from(bytes),
    mime = imageMime(b)
  const common = { id: randomUUID(), name: basename(name).slice(0, 240) || '附件', size: b.length }
  if (mime) return { ...common, kind: 'image', mime, data: b.toString('base64') }
  if (!b.includes(0)) {
    try {
      const text = new TextDecoder('utf8', { fatal: true }).decode(b)
      return { ...common, kind: 'text', mime: 'text/plain', data: text }
    } catch {}
  }
  return { ...common, kind: 'binary', mime: 'application/octet-stream', data: b.toString('base64') }
}
export function validateAttachments(raw: unknown): Attachment[] {
  if (!Array.isArray(raw) || raw.length > 12) throw new Error('每条消息最多 12 个附件')
  let total = 0
  const result = raw.map((a) => {
    if (
      !a ||
      typeof a.id !== 'string' ||
      typeof a.name !== 'string' ||
      a.name.length > 240 ||
      !['text', 'folder', 'image', 'binary'].includes(a.kind) ||
      typeof a.data !== 'string' ||
      typeof a.mime !== 'string' ||
      !Number.isSafeInteger(a.size) ||
      a.size < 0 ||
      a.size > fileLimit
    )
      throw new Error('无效附件')
    const encoded = a.kind === 'image' || a.kind === 'binary'
    if (
      a.data.length > fileLimit * 1.4 ||
      (encoded &&
        (!/^[A-Za-z0-9+/]*={0,2}$/.test(a.data) || Buffer.byteLength(a.data, 'base64') !== a.size)) ||
      (!encoded && Buffer.byteLength(a.data) !== a.size)
    )
      throw new Error('附件大小与内容不符')
    if (a.kind === 'image' && imageMime(Buffer.from(a.data, 'base64')) !== a.mime)
      throw new Error('图片格式不符')
    total += a.size
    return { id: a.id, name: a.name, kind: a.kind, mime: a.mime, size: a.size, data: a.data }
  })
  if (total > totalLimit) throw new Error('每条消息附件总量上限 12 MiB')
  return result
}
export async function fromPath(path: string, protectedDir: string): Promise<Attachment> {
  const real = await realpath(path)
  const protectedPath = (file: string) => {
    const p = relative(protectedDir, file)
    return !isAbsolute(p) && p !== '..' && !p.startsWith('..' + sep)
  }
  if (protectedPath(real)) throw new Error('请选择应用数据目录以外的附件')
  const info = await lstat(real)
  if (info.isFile()) {
    if (info.size > fileLimit) throw new Error(basename(real) + ' 超过 4 MiB')
    return fromBytes(basename(real), await readFile(real))
  }
  if (!info.isDirectory()) throw new Error('不支持此文件类型')
  const lines: string[] = [],
    todo = ['']
  let count = 0,
    chars = 0
  while (todo.length && count < 160 && chars < 24000) {
    const dir = todo.shift()!
    for (const e of (await readdir(join(real, dir), { withFileTypes: true })).sort((a, b) =>
      a.name.localeCompare(b.name)
    )) {
      const name = dir ? dir + '/' + e.name : e.name,
        file = join(real, name)
      if (omit(e.name) || e.isSymbolicLink() || protectedPath(file)) continue
      let line = name + (e.isDirectory() ? '/' : '')
      if (e.isDirectory()) todo.push(name)
      else if (
        e.isFile() &&
        /\.(md|txt|[jt]sx?|py|rs|go|json)$/i.test(e.name) &&
        (await lstat(file)).size < 32000
      ) {
        line += '\n' + (await readFile(file, 'utf8')).slice(0, 450)
      }
      lines.push(line)
      chars += line.length
      count++
      if (count >= 160 || chars >= 24000) break
    }
  }
  const data = lines.join('\n') + (count >= 160 || chars >= 24000 ? '\n[目录快照已截断]' : '')
  return {
    id: randomUUID(),
    name: basename(real),
    kind: 'folder',
    mime: 'text/plain',
    size: Buffer.byteLength(data),
    data
  }
}
