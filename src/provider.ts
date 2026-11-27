import { keyFor, loopback } from './config.js'
import type { Completion, ModelConfig, ToolCall, WireMessage } from './types.js'
import { resolveTools, type ToolSelection } from './offered-tools.js'
import { outputReserve } from './context.js'
import {DEFAULT_CONTEXT_WINDOW} from './limits.js'

/** A transport chunk can split a code point, an SSE line, or a tool argument. */
export async function readCompletion(body: ReadableStream<Uint8Array>, onText: (delta: string) => void, onReasoning?: (delta:string)=>void): Promise<Completion> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  const calls = new Map<number, ToolCall>()
  let buffer = '', text = '', reasoning = '', finish = '', done = false
  let data: string[] = []
  let usage:Completion['usage']
  function dispatch() {
    if (!data.length) return
    const payload = data.join('\n').trim()
    data = []
    if (!payload) return
    if (payload === '[DONE]') { done = true; return }
    const frame = JSON.parse(payload)
    if (frame.error) throw new Error('模型在流式响应中返回错误')
    const counts=frame.usage
    if(Number.isSafeInteger(counts?.prompt_tokens)&&counts.prompt_tokens>=0&&Number.isSafeInteger(counts.completion_tokens)&&counts.completion_tokens>=0){
      usage={input:counts.prompt_tokens,output:counts.completion_tokens}
    }
    const choice = frame.choices?.[0]
    if (!choice) return
    const delta = choice.delta ?? {}
    if (typeof delta.content === 'string') { text += delta.content; onText(delta.content) }
    if (typeof delta.reasoning_content === 'string') reasoning += delta.reasoning_content
    const visible=delta.reasoning_summary??delta.reasoning_content
    if(typeof visible==='string'&&visible)onReasoning?.(visible)
    for (const partial of delta.tool_calls ?? []) {
      const i = partial.index
      if (!Number.isInteger(i) || i < 0 || i > 63) throw new Error('无效的工具调用序号')
      const call = calls.get(i) ?? { id: '', type: 'function', function: { name: '', arguments: '' } }
      call.id += partial.id ?? ''
      call.function.name += partial.function?.name ?? ''
      call.function.arguments += partial.function?.arguments ?? ''
      calls.set(i,call)
    }
    if (choice.finish_reason) finish = choice.finish_reason
  }
  function line(s: string) {
    s = s.replace(/\r$/,'')
    if (!s) dispatch()
    else if (s.startsWith('data:')) data.push(s.slice(5).replace(/^ /,''))
  }
  try {
    while (!done) {
      const part = await reader.read()
      buffer += part.done ? decoder.decode() : decoder.decode(part.value,{ stream: true })
      let newline: number
      while (!done && (newline = buffer.indexOf('\n')) >= 0) {
        line(buffer.slice(0,newline))
        buffer = buffer.slice(newline + 1)
      }
      if (part.done) { if (buffer) line(buffer); dispatch(); break }
    }
  } finally { await reader.cancel().catch(() => undefined); reader.releaseLock() }
  if (finish === 'length') throw new Error('模型达到本次输出长度上限')
  if (finish && !['stop','tool_calls'].includes(finish)) throw new Error('模型未完成本轮输出')
  if (!done && !finish) throw new Error('模型连接提前断开')
  const ordered = [...calls].sort(([a],[b]) => a-b).map(([,call]) => call)
  if (ordered.some(c => !c.id || !c.function.name) || (finish === 'tool_calls' && !ordered.length)) throw new Error('工具调用不完整')
  if (!text && !ordered.length) throw new Error('模型返回空响应')
  return { text, calls: ordered, reasoning, ...(usage?{usage}:{}) }
}

export async function requestModel(model: ModelConfig, messages: WireMessage[], withTools: ToolSelection,
  signal: AbortSignal, onText: (delta: string) => void, outputLimit?:number, onReasoning?:(delta:string)=>void): Promise<Completion> {
  const url = new URL(model.baseURL)
  const key = keyFor(model)
  const tools=resolveTools(withTools)
  if (!key && !loopback(url)) throw new Error('请先在模型设置中填写 API Key')
  const response = await fetch(model.baseURL + '/chat/completions',{
    method: 'POST', redirect: 'error', signal: AbortSignal.any([signal,AbortSignal.timeout(180000)]),
    headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: 'Bearer ' + key } : {}) },
    body: JSON.stringify({ model: model.model, messages, stream: true, max_tokens:Math.min(outputLimit??Infinity,outputReserve(model.contextWindow??DEFAULT_CONTEXT_WINDOW)),
      ...(tools.length ? { tools } : {}),
      ...(url.origin === 'https://api.deepseek.com' ? { thinking: { type: 'disabled' }, stream_options:{include_usage:true} } : {}) })
  })
  if (!response.ok || !response.body) {
    await response.body?.cancel()
    const hints: Record<number,string> = { 400: '请检查模型名称与协议', 401: '请核对 API Key', 402: '账户余额不足', 403: '服务端拒绝访问', 404: '请核对服务地址和模型', 429: '请求过于频繁，请稍后重试' }
    throw new Error('模型服务 HTTP ' + response.status + ' · ' + (hints[response.status] ?? '服务暂时不可用'))
  }
  return readCompletion(response.body,onText,onReasoning)
}
