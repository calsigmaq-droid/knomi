import type { ToolCall, WireMessage } from './types.js'
import { excerpt, tokenCost } from './token-budget.js'

const cost = (messages: WireMessage[]) => messages.reduce((n, m) => n + tokenCost(m), 0)
export const MAX_OLD_TOOL_TOKENS = 2048
export interface ToolContextStats {
  olderTokens: number
  olderResults: number
  latestResults: number
  pagedResults: number
}

function describe(name: string, output: string, failed: boolean) {
  if (!failed && name === 'list_files') {
    const lines = output.split('\n')
    return excerpt(lines.length + ' entries: ' + lines.slice(0, 5).join(', '), 210)
  }
  if (!failed && name === 'read_file') {
    const declarations = output.match(
      /^[ \t]*(?:export\s+(?:default\s+)?|(?:async\s+)?def\s+|func\s+|class\s+|pub\s+(?:fn|struct)\s+)[^\n]{1,90}/gm
    )
    return excerpt(
      declarations?.length
        ? 'Declarations: ' +
            declarations
              .slice(0, 4)
              .map((s) => s.trim())
              .join(' / ')
        : output,
      210
    )
  }
  if (!failed && ['read_project_graph', 'browser_open', 'browser_read', 'web_search'].includes(name)) {
    try {
      const data = JSON.parse(output)
      if (data.revision !== undefined)
        return excerpt(
          'revision ' +
            data.revision +
            '; ' +
            (data.node?.label ?? (data.nodes?.length ?? 0) + ' nodes') +
            '; ' +
            (data.edges?.length ?? 0) +
            ' edges',
          210
        )
      if (data.title && data.url) return excerpt(data.title + ' · ' + data.url, 210)
      if (Array.isArray(data.results))
        return excerpt(
          data.results
            .slice(0, 3)
            .map((r: { title?: string }) => r.title)
            .join(' / '),
          210
        )
    } catch {
      /* A non-JSON result can still be summarized as text. */
    }
  }
  return excerpt(output, 210)
}

/** Only complete, paired tool exchanges enter the provider request. Receipts are never written over the transcript. */
export class ToolContext {
  private receipts = new WeakMap<WireMessage, WireMessage>()
  result(call: ToolCall, output: string, target: string, failed: boolean, ref?: string): WireMessage {
    const raw: WireMessage = { role: 'tool', tool_call_id: call.id, content: output }
    this.receipt(raw, call, target, failed, ref)
    return raw
  }
  private receipt(raw: WireMessage, call?: ToolCall, target = '', failed = false, ref?: string): WireMessage {
    const cached = this.receipts.get(raw)
    if (cached) return cached
    const output = typeof raw.content === 'string' ? raw.content : ''
    const name = call?.function.name ?? 'tool'
    const compact: WireMessage = {
      role: 'tool',
      tool_call_id: raw.tool_call_id,
      content: JSON.stringify({
        archived: true,
        tool: name,
        ...(target ? { target: excerpt(target, 160) } : {}),
        ...(ref ? { ref } : {}),
        chars: output.length,
        ...(failed ? { error: true } : {}),
        summary: describe(name, output, failed)
      })
    }
    this.receipts.set(raw, compact)
    this.receipts.set(compact, compact)
    return compact
  }
  project(active: WireMessage[], budget: number, window: number) {
    const stats: ToolContextStats = { olderTokens: 0, olderResults: 0, latestResults: 0, pagedResults: 0 }
    const starts = active.flatMap((m, i) => (m.role === 'assistant' && m.tool_calls?.length ? [i] : []))
    if (!starts.length) return { messages: active, stats }
    const prefix = active.slice(0, starts[0]),
      latest = active.slice(starts.at(-1))
    const latestCalls = new Map(latest[0].tool_calls!.map((c) => [c.id, c]))
    stats.latestResults = latest.filter((m) => m.role === 'tool').length
    let currentCost = cost(prefix) + cost(latest)
    if (currentCost > budget) {
      // Page the fewest large results necessary. Small parallel results and all call IDs stay intact.
      const candidates = latest
        .flatMap((m, i) => {
          if (m.role !== 'tool') return []
          const compact = this.receipt(m, latestCalls.get(m.tool_call_id!))
          return [{ i, compact, saved: tokenCost(m) - tokenCost(compact) }]
        })
        .sort((a, b) => b.saved - a.saved)
      for (const c of candidates) {
        if (currentCost <= budget || c.saved <= 0) break
        latest[c.i] = c.compact
        currentCost -= c.saved
        stats.pagedResults++
      }
    }
    const allowance = Math.max(
      0,
      Math.min(MAX_OLD_TOOL_TOKENS, Math.floor(window * 0.06), budget - currentCost)
    )
    const kept: WireMessage[][] = []
    for (let i = starts.length - 2; i >= 0; i--) {
      const group = active.slice(starts[i], starts[i + 1])
      const calls = new Map(group[0].tool_calls!.map((c) => [c.id, c]))
      const compact = group.map((m) => (m.role === 'tool' ? this.receipt(m, calls.get(m.tool_call_id!)) : m))
      const size = cost(compact)
      // Evict large historical arguments/reasoning with their results instead of corrupting the protocol pair.
      if (stats.olderTokens + size > allowance) continue
      kept.push(compact)
      stats.olderTokens += size
      stats.olderResults += compact.length - 1
    }
    return { messages: [...prefix, ...kept.reverse().flat(), ...latest], stats }
  }
}
