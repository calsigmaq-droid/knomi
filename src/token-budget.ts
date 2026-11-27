import type { WireMessage } from './types.js'

export const estimate = (s: string) => Math.ceil((Buffer.byteLength(s) + s.length) / 5) + 2
export function excerpt(s: string, n: number) {
  if (s.length <= n) return s
  if (n < 40) return s.slice(0, Math.max(0, n))
  return s.slice(0, Math.floor(n * 0.7)) + '\n[…已压缩…]\n' + s.slice(-Math.floor(n * 0.26))
}
export function tokenCost(m: WireMessage) {
  let sum = 8 + estimate(JSON.stringify(m.tool_calls ?? [])) + estimate(m.reasoning_content ?? '')
  if (Array.isArray(m.content))
    for (const part of m.content) sum += part.type === 'text' ? estimate(part.text) : 4096
  else sum += estimate(m.content ?? '')
  return sum
}
