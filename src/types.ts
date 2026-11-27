export const AGENT_ID = 'knomi' as const
import type { Attachment } from './features.js'
export const VERSION = '0.7.0'

export interface Profile {
  id: string
  name: string
}

export interface Message {
  id: string
  turn: string
  started: number
  position: number
  at: number
  role: 'user' | 'assistant' | 'tool'
  state: 'done' | 'interrupted' | 'error'
  text: string
  attachments?: Attachment[]
  skill?: string
  activity?: 'progress' | 'reasoning'
}

export interface Session {
  id: string
  title: string
  model: string
  created: number
  updated: number
}

export interface Transcript extends Session {
  messages: Message[]
}

export interface Archive {
  format: 'knomi.history'
  version: 1
  agent: typeof AGENT_ID
  exported: number
  profiles: { profile: Profile; sessions: Transcript[] }[]
}

export interface ModelConfig {
  id: string
  model: string
  baseURL: string
  apiKey: string
  vision?: boolean
  contextWindow?: number
}

export interface Config {
  version: 1
  defaultModel: string
  models: ModelConfig[]
}

export interface ToolCall {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
}

export interface WireMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string | null | ({type:'text'; text:string}|{type:'image_url';image_url:{url:string}})[]
  tool_calls?: ToolCall[]
  tool_call_id?: string
  reasoning_content?: string
}

export interface Completion {
  text: string
  calls: ToolCall[]
  reasoning?: string
  usage?: {input:number;output:number}
}

export interface FileChange { path: string; before: string | null; after: string; scope?: 'library'|'workspace' }
export type Approval = (change: FileChange) => Promise<boolean>
