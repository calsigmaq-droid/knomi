import {DEFAULT_OUTPUT_TOKENS} from './limits.js'
export type Language = 'zh-CN' | 'en'
export interface AppSettings {
  maxModelSteps: number
  maxOutputTokens: number
  language: Language
  theme: 'system' | 'light' | 'dark'
  zoom: number
  sendKey: 'enter' | 'modifier'
  webAccess: boolean
  sidebarWidth: number|null
  detailWidth: number|null
}
export const zoomLevels=[50,67,75,80,90,100,110,125,150,175,200,250,300]
export type ZoomAction='in'|'out'|'reset'
export function zoomShortcut(input:{type:string;key:string;code?:string;meta?:boolean;control?:boolean;alt?:boolean;isComposing?:boolean},platform:string):ZoomAction|undefined{
  if(input.type!=='keyDown'||input.alt||input.isComposing||!(platform==='darwin'?input.meta&&!input.control:input.control&&!input.meta))return
  if(input.key==='+'||input.key==='='||input.code==='NumpadAdd')return 'in'
  if(input.key==='-'||input.code==='NumpadSubtract')return 'out'
  if(input.key==='0'||input.code==='Numpad0')return 'reset'
}
export function nextZoom(current:number,action:ZoomAction){
  if(action==='reset')return 100
  const index=zoomLevels.indexOf(current)
  return zoomLevels[Math.max(0,Math.min(zoomLevels.length-1,index+(action==='in'?1:-1)))]
}

export const defaults: Readonly<AppSettings> = {
  maxModelSteps: 2000,
  maxOutputTokens: DEFAULT_OUTPUT_TOKENS,
  language: 'zh-CN',
  theme: 'system',
  zoom: 100,
  sendKey: 'enter',
  webAccess: true,sidebarWidth:null,detailWidth:null
}

export function updateSettings(current: AppSettings, patch: Partial<AppSettings>): AppSettings {
  const next = { ...current, ...patch }
  if (!Number.isSafeInteger(next.maxModelSteps) || next.maxModelSteps < 1)
    throw new Error('每轮调用上限须为正整数')
  if (!Number.isSafeInteger(next.maxOutputTokens) || next.maxOutputTokens < 1)
    throw new Error('单次输出上限须为正整数')
  if (
    !['zh-CN', 'en'].includes(next.language) ||
    !['system', 'light', 'dark'].includes(next.theme) ||
    !zoomLevels.includes(next.zoom) ||
    ![next.sidebarWidth,next.detailWidth].every(w=>w===null||(typeof w==='number'&&Number.isSafeInteger(w)&&w>0)) ||
    !['enter', 'modifier'].includes(next.sendKey) ||
    typeof next.webAccess !== 'boolean'
  )
    throw new Error('无效的应用设置')
  return next
}
