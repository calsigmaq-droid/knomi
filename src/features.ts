export type Permission = 'ask' | 'assist' | 'full'
export const permissionNames: Record<Permission, string> = {
  ask: '请求批准',
  assist: '帮我批准',
  full: '完全权限'
}
export interface Skill {
  english?: {description:string;body:string}
  id: string
  name: string
  description: string
  body: string
  builtin: boolean
}
export interface Attachment {
  id: string
  name: string
  kind: 'text' | 'image' | 'folder' | 'binary'
  mime: string
  size: number
  /** Text/folder snapshot or base64 for a binary attachment. Omitted in UI state. */
  data?: string
}
export interface GraphNode {
  id: string
  label: string
  kind: 'project' | 'component' | 'entry' | 'dependency'
  description: string
  evidence: string[]
  note?: string
  manual?: boolean
}
export interface GraphEdge {
  from: string
  to: string
  relation: string
  evidence: string
  manual?: boolean
}
export interface ProjectGraph {
  version: 1
  revision: number
  updated: number
  nodes: GraphNode[]
  edges: GraphEdge[]
  hiddenNodes?: string[]
  hiddenEdges?: string[]
  coverage?: string
}
export interface GraphPatch {
  baseRevision: number
  nodes?: (Partial<GraphNode> & { id: string })[]
  edges?: GraphEdge[]
  removeNodes?: string[]
  removeEdges?: GraphEdge[]
}
export interface LibraryFile {
  path: string
  size: number
}
export interface LibraryView {
  directory: string
  graph: ProjectGraph
  files: LibraryFile[]
}
export interface ContextInfo {
  toolContext?: {olderTokens:number;olderResults:number;latestResults:number;pagedResults:number}
  model?: string
  measured?: boolean
  inputTokens?:number
  outputTokens?:number
  used: number
  limit: number
  reserve: number
  covered: number
  summary: string
  signature: string
  method?: 'extract' | 'model'
}
export type Frequency = 'once' | 'daily' | 'weekly' | 'interval'
export interface ScheduleInput {
  name: string
  prompt: string
  frequency: Frequency
  next: number
  minutes: number
  model: string
  permission: Permission
  skill?: string
}
export interface Schedule extends ScheduleInput {
  id: string
  owner: string
  workspace: string
  enabled: boolean
  last: number
  status: string
  session: string
}
