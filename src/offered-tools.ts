import { toolDefinitions } from './workspace.js'
export interface ToolDefinition {
  type: string
  function: { name: string; description: string; parameters: object }
}
const webDefinitions: ToolDefinition[] = [
  {
    type: 'function',
    function: {
      name: 'web_search',
      description:
        'Search the public web for current information. Returns ranked titles, source URLs and snippets.',
      parameters: {
        type: 'object',
        required: ['query'],
        properties: { query: { type: 'string' } },
        additionalProperties: false
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'browser_open',
      description: 'Open a public HTTP(S) document in the reader. Returns source URL, title, text and links.',
      parameters: {
        type: 'object',
        required: ['url'],
        properties: { url: { type: 'string' } },
        additionalProperties: false
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'browser_read',
      description:
        'Read the open public document, optionally from a character offset. Returns the next offset for longer pages.',
      parameters: {
        type: 'object',
        properties: { offset: { type: 'integer', minimum: 0 } },
        additionalProperties: false
      }
    }
  }
]
export function offeredTools(workspace: boolean, web: boolean): ToolDefinition[] {
  return [...(workspace ? toolDefinitions : []), ...(web ? webDefinitions : [])]
}
export type ToolSelection = boolean | ToolDefinition[]
export const resolveTools = (selection: ToolSelection): ToolDefinition[] =>
  typeof selection === 'boolean' ? (selection ? toolDefinitions : []) : selection
