export interface DockBounds {
  x: number
  y: number
  width: number
  height: number
}
export interface BrowserState {
  url: string
  title: string
  back: boolean
  forward: boolean
  loading: boolean
  error: string
}
export type BrowserAction =
  | { type: 'go'; url: string }
  | { type: 'back' | 'forward' | 'reload' | 'state' | 'reset' }
export interface WebResult {
  title: string
  url: string
  snippet: string
}
export interface PublicPage {
  title: string
  url: string
  text: string
  links: { title: string; url: string }[]
}
export interface WebTools {
  search(query: string, signal: AbortSignal): Promise<{ provider: string; results: WebResult[] }>
  open(url: string, signal: AbortSignal): Promise<PublicPage>
  read(
    offset: number,
    signal: AbortSignal
  ): Promise<{ title: string; url: string; text: string; offset: number; nextOffset: number | null }>
}
