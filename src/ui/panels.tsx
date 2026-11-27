import {useText} from './language.js'
import {DEFAULT_CONTEXT_WINDOW} from '../limits.js'
import { useEffect, useState } from 'react'
import { ArchiveRestore, ArrowRight, BookOpen, Check, Download, FileText, FolderOpen, GitMerge, HardDrive, MessageSquare, Plus, Search, Settings2, Upload } from 'lucide-react'
import type { Snapshot } from '../bridge.js'
import type { HistoryScope, ImportMode } from '../store.js'
import type { Action, Panel } from './controls.js'
import { leaf, Modal } from './controls.js'

interface Props { state: Snapshot; act: Action; close: () => void }
const names: Record<Panel,string> = { search: '搜索会话', workspace: '工作区', memory: '记忆', data: '聊天记录', account: '账号', models: '模型设置' }

export function ModelSettings({ state, act, close }: Props) {
  const ui=useText()

  const initial = state.models.find(m => m.id === state.model) ?? state.models[0]
  const [selection, select] = useState(initial?.id ?? '+')
  const [id,setId] = useState(initial?.id ?? '')
  const [model,setModel] = useState(initial?.model ?? '')
  const [url,setUrl] = useState(initial?.baseURL ?? '')
  const [key,setKey] = useState('')
  const [vision,setVision]=useState(initial?.vision??false),[contextWindow,setWindow]=useState(initial?.contextWindow??DEFAULT_CONTEXT_WINDOW)
  function pick(value: string) {
    const m = state.models.find(m => m.id === value)
    select(value); setId(m?.id ?? ''); setModel(m?.model ?? ''); setUrl(m?.baseURL ?? ''); setKey('');setVision(m?.vision??false);setWindow(m?.contextWindow??DEFAULT_CONTEXT_WINDOW)
  }
  return <form onSubmit={async e => {
    e.preventDefault()
    if (await act({ type: 'saveModel', config: { id, model, baseURL: url, apiKey: key,vision,contextWindow } })) {setKey('');close()}
  }}>
    <label>{ui("模型配置")}<select aria-label={ui("模型配置")} value={selection} onChange={e => pick(e.target.value)}>
      {state.models.map(m => <option key={m.id} value={m.id}>{m.id}</option>)}<option value="+">{ui("＋ 添加模型")}</option>
    </select></label>
    {selection === '+' && <label>{ui("配置名称")}<input required value={id} onChange={e => setId(e.target.value)} placeholder="my-model"/></label>}
    <label>{ui("模型 ID")}<input required value={model} onChange={e => setModel(e.target.value)} placeholder="deepseek-flash"/></label>
    <label>{ui("API 地址")}<input required type="url" value={url} onChange={e => setUrl(e.target.value)} placeholder="https://api.deepseek.com"/></label>
    <label>API Key<input type="password" autoComplete="off" spellCheck={false} value={key} onChange={e => setKey(e.target.value)}
      placeholder={state.models.find(m => m.id === selection)?.hasKey ? ui("已配置 · 留空保留") : ui("输入 API Key")}/></label>
    <div className="fields"><label>{ui("上下文窗口（tokens）")}<input type="number" min="4096" max="1000000" value={contextWindow} onChange={e=>setWindow(Number(e.target.value))}/></label>
    <label>{ui("图片输入")}<select value={String(vision)} onChange={e=>setVision(e.target.value==='true')}><option value="true">{ui("启用")}</option><option value="false">{ui("禁用")}</option></select></label></div>
    <details className="field-note"><summary>{ui("本地配置文件")}</summary><code>{state.configPath}</code></details>
    <footer><button className="primary" type="submit"><Check/>{ui("保存并使用")}</button></footer>
  </form>
}

function DataPanel({ state, act }: Props) {
  const ui=useText()

  const [scope,setScope] = useState<HistoryScope>('device')
  const [format,setFormat] = useState<'md' | 'json'>('md')
  const [mode,setMode] = useState<ImportMode>('merge')
  return <>
    <h3><Download/>{ui("导出记录")}</h3>
    <div className="fields"><label>{ui("范围")}<select value={scope} onChange={e => setScope(e.target.value as HistoryScope)}>
      <option value="device">{ui("本机全部账号")}</option><option value="account">{ui("当前账号 · ")}{state.profile.name}</option>
      <option value="session" disabled={!state.selected}>{ui("当前会话")}</option>
    </select></label><label>{ui("文件格式")}<select value={format} onChange={e => setFormat(e.target.value as 'md'|'json')}>
      <option value="md">Markdown (.md)</option><option value="json">JSON (.json)</option>
    </select></label></div>
    <button className="secondary" onClick={() => void act({ type: 'export',scope,format })}><Download/>{ui("导出文件")}</button>
    <hr/><h3><ArchiveRestore/>{ui("导入记录")}</h3>
    <label>{ui("导入方式")}<select value={mode} onChange={e => setMode(e.target.value as ImportMode)}>
      <option value="merge">{ui("合并到 ")}{state.profile.name}{ui("（自动去重）")}</option><option value="copy">{ui("导入为独立副本")}</option>
      <option value="restore">{ui("恢复归档中的全部账号分组")}</option>
    </select></label>
    <button className="secondary" onClick={() => void act({ type: 'import',mode })}><Upload/>{ui("选择历史文件")}</button>
    <p className="field-note">{ui('支持 knomi 归档、ChatGPT / Claude 导出 JSON 和 role/content 消息列表。')}</p>
  </>
}
function AccountPanel({ state, act }: Props) {
  const ui=useText()

  const [name,setName] = useState('')
  const others = state.profiles.filter(p => p.id !== 'me')
  const [target,setTarget] = useState(state.profile.id === 'me' ? others[0]?.id : state.profile.id)
  return <>
    <h3>{ui("本机账号档案")}</h3><div className="choice-list">{state.profiles.map(p => <button key={p.id} onClick={() => void act({ type: 'profile', id: p.id })}>
      <span className="avatar small">{Array.from(p.name)[0]}</span><span>{p.name}</span>{p.id === state.profile.id && <Check className="right"/>}
    </button>)}</div>
    <form className="inline-form" onSubmit={async e => { e.preventDefault(); if (await act({ type: 'createProfile',name })) setName('') }}>
      <input aria-label={ui("新档案名称")} value={name} onChange={e => setName(e.target.value)} placeholder={ui("新档案名称")} maxLength={80}/>
      <button className="secondary" disabled={!name.trim()}><Plus/>{ui("新建档案")}</button>
    </form>
    {others.length > 0 && <><hr/><h3><GitMerge/>{ui("合并 me 的聊天记录")}</h3><div className="inline-form">
      <select aria-label={ui("合并目标")} value={target || others[0].id} onChange={e => setTarget(e.target.value)}>{others.map(p => <option value={p.id} key={p.id}>{p.name}</option>)}</select>
      <button className="secondary" onClick={() => void act({ type: 'mergeMe',target: target || others[0].id })}>{ui("合并到此账号")}</button></div></>}
    <p className="muted account-status">{ui("线上登录服务待接入")}</p>
  </>
}
function SearchPanel({ state, act, close }: Props) {
  const ui=useText()

  const [query,setQuery] = useState('')
  const [ids,setIds] = useState<string[]>([])
  useEffect(() => { let current = true
    void window.knomi.search(query).then(list => { if (current) setIds(list) })
    return () => { current = false }
  },[query,state.sessions.length])
  const sessions = state.sessions.filter(s => ids.includes(s.id))
  return <><div className="search-field"><Search/><input autoFocus aria-label={ui("搜索标题或正文")} placeholder={ui("搜索标题或正文…")} value={query} onChange={e => setQuery(e.target.value)}/></div>
    <div className="choice-list results">{sessions.map(s => <button key={s.id} onClick={async () => { if (await act({ type: 'open',id: s.id })) close() }}><MessageSquare/><span>{s.title}</span><ArrowRight className="right"/></button>)}</div>
    {!sessions.length && <p className="muted">{ui("没有匹配的会话")}</p>}</>
}
function MemoryPanel({ state, act, close }: Props) {
  const ui=useText()

  const [text,setText] = useState(state.memory)
  return <form onSubmit={async e => { e.preventDefault(); if (await act({ type: 'memory',text })) close() }}>
    <label>{state.profile.name} · {state.workspace ? leaf(state.workspace) : ui("未选工作区的会话")}<textarea rows={7} value={text} maxLength={8000} placeholder={ui("记录希望 knomi 跨会话记住的约定…")} onChange={e => setText(e.target.value)}/></label>
    <footer><button className="primary"><BookOpen/>{ui("保存记忆")}</button></footer></form>
}
function WorkspacePanel({ state, act }: Props) {
  const ui=useText()

  return <><h3><HardDrive/>{ui("当前工作区")}</h3><p className="path">{state.workspace || ui("尚未选择文件夹")}</p>
    <div className="button-row"><button className="secondary" onClick={() => void act({ type: 'workspace' })}><FolderOpen/>{state.workspace ? ui("更换文件夹") : ui("选择文件夹")}</button>
    {state.workspace && !state.selected && <button className="text-button" onClick={() => void act({ type: 'detach' })}>{ui("移除关联")}</button>}</div>
    {state.workspace && <p className="muted"><FileText size={14}/>{ui(" 项目说明文件 · KNOMI.md")}</p>}</>
}
export function Panels({ panel,notice,...props }: Props & { panel: Panel; notice: string }) {
  const ui=useText()

  const Contents = { search: SearchPanel, workspace: WorkspacePanel, memory: MemoryPanel, data: DataPanel, account: AccountPanel, models: ModelSettings }[panel]
  return <Modal title={ui(names[panel])} close={props.close}><Contents {...props}/>{notice && <p className="panel-notice" role="status">{notice}</p>}</Modal>
}
