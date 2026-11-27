import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import type { Config, ModelConfig } from './types.js'
import {DEFAULT_CONTEXT_WINDOW} from './limits.js'

const defaultConfig: Config = {
  version: 1, defaultModel: 'demo', models: [
    { id: 'deepseek', model: 'deepseek-flash', baseURL: 'https://api.deepseek.com', apiKey: '' },
    { id: 'deepseek-pro', model: 'deepseek-v4-pro', baseURL: 'https://api.deepseek.com', apiKey: '' }
  ]
}

export function loopback(url: URL) { return ['localhost','127.0.0.1','[::1]'].includes(url.hostname) }
export function validateModel(m: ModelConfig): ModelConfig {
  if (!m || !/^[a-zA-Z0-9_-]{1,80}$/.test(m.id) || m.id === 'demo') throw new Error('配置名须为字母、数字、短横线或下划线')
  if (typeof m.model !== 'string' || !m.model.trim() || m.model.length > 200 || typeof m.apiKey !== 'string') throw new Error('请填写有效的模型名称和 API Key 字段')
  const url = new URL(m.baseURL)
  if (url.username || url.password || url.search || url.hash ||
      (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback(url)))) throw new Error('服务地址须使用 HTTPS，本机地址也可使用 HTTP')
  const contextWindow=m.contextWindow??DEFAULT_CONTEXT_WINDOW
  if(!Number.isInteger(contextWindow)||contextWindow<4096||contextWindow>1000000) throw new Error('上下文窗口须在 4096 到 1000000 tokens 之间')
  return { id: m.id, model: m.model.trim(), baseURL: url.href.replace(/\/+$/,''), apiKey: m.apiKey.trim(),
    contextWindow, vision:m.vision??(url.origin==='https://api.deepseek.com'&&m.model==='deepseek-flash') }
}

export function keyFor(model: ModelConfig): string {
  const url = new URL(model.baseURL)
  return model.apiKey || (url.origin === 'https://api.deepseek.com' ? process.env.DEEPSEEK_API_KEY ?? '' : '')
}

export class ConfigFile {
  constructor(readonly path: string) {
    if (!existsSync(path)) this.write(defaultConfig)
  }
  read(): Config {
    try {
      const raw = JSON.parse(readFileSync(this.path,'utf8')) as Config
      if (raw.version !== 1 || !Array.isArray(raw.models)) throw new Error('版本或模型列表无效')
      const models = raw.models.map(validateModel)
      if (new Set(models.map(m => m.id)).size !== models.length) throw new Error('配置名重复')
      if (raw.defaultModel !== 'demo' && !models.some(m => m.id === raw.defaultModel)) throw new Error('默认模型不存在')
      return { version: 1, defaultModel: raw.defaultModel, models }
    } catch (e) { throw new Error('请检查 ' + this.path + '。' + (e instanceof SyntaxError ? 'JSON 格式错误' : (e as Error).message)) }
  }
  write(config: Config) {
    const temp = this.path + '.' + randomUUID() + '.tmp'
    writeFileSync(temp,JSON.stringify(config,null,2) + '\n',{ mode: 0o600, flag: 'wx' })
    renameSync(temp,this.path)
  }
  saveModel(input: ModelConfig) {
    const config = this.read()
    const next = validateModel(input)
    const old = config.models.find(m => m.id === next.id)
    if (!next.apiKey && old?.baseURL === next.baseURL) next.apiKey = old.apiKey
    config.models = [...config.models.filter(m => m.id !== next.id),next]
    config.defaultModel = next.id
    this.write(config)
  }
}
