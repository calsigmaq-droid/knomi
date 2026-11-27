import { useEffect, useState } from 'react'
import { ArrowLeft, Check, Monitor, PanelTop, SlidersHorizontal, Sun, Moon, Waypoints } from 'lucide-react'
import type { Snapshot } from '../bridge.js'
import type { AppSettings } from '../preferences.js'
import {zoomLevels} from '../preferences.js'
import type { Action } from './controls.js'
import { IconButton } from './controls.js'
import { ModelSettings } from './panels.js'
import { useText } from './language.js'

export type SettingsTab = 'general' | 'models' | 'appearance'
const tabs = [
  ['general', '通用', SlidersHorizontal],
  ['models', '模型配置', Waypoints],
  ['appearance', '外观', PanelTop]
] as const
export function SettingsPage({
  state,
  act,
  tab,
  setTab,
  close,
  onModelSaved
}: {
  state: Snapshot
  act: Action
  tab: SettingsTab
  setTab: (t: SettingsTab) => void
  close: () => void
  onModelSaved: () => void
}) {
  const ui = useText(),
    prefs = state.settings
  const [limit, setLimit] = useState(String(prefs.maxModelSteps))
  const [outputLimit, setOutputLimit] = useState(String(prefs.maxOutputTokens))
  useEffect(() => setLimit(String(prefs.maxModelSteps)), [prefs.maxModelSteps])
  useEffect(() => setOutputLimit(String(prefs.maxOutputTokens)), [prefs.maxOutputTokens])
  const save = (patch: Partial<AppSettings>) => act({ type: 'settings', patch })
  return (
    <section className="manage-page settings-page">
      <header className="page-heading settings-heading">
        <IconButton label={ui('关闭设置')} onClick={close}>
          <ArrowLeft />
        </IconButton>
        <h1>{ui('设置')}</h1>
      </header>
      <div className="settings-tabs" role="tablist" aria-label={ui('设置')}>
        {tabs.map(([id, label, Icon]) => (
          <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>
            <Icon />
            {ui(label)}
          </button>
        ))}
      </div>
      <div className="settings-body" role="tabpanel" aria-label={ui(tabs.find(([id]) => id === tab)![1])}>
        {tab === 'models' ? (
          <div className="modal-body model-form">
            <ModelSettings state={state} act={act} close={onModelSaved} />
          </div>
        ) : tab === 'appearance' ? (
          <>
            <div className="settings-row">
              <span>{ui('主题')}</span>
              <div className="setting-segments" role="group" aria-label={ui('主题')}>
                {(
                  [
                    ['system', '跟随系统', Monitor],
                    ['light', '浅色', Sun],
                    ['dark', '深色', Moon]
                  ] as const
                ).map(([value, label, Icon]) => (
                  <button
                    key={value}
                    aria-pressed={prefs.theme === value}
                    onClick={() => void save({ theme: value })}
                  >
                    <Icon />
                    {ui(label)}
                  </button>
                ))}
              </div>
            </div>
            <label className="settings-row">
              <span>{ui('界面缩放')}</span>
              <select value={prefs.zoom} onChange={(e) => void save({ zoom: Number(e.target.value) })}>
                {zoomLevels.map((n) => (
                  <option key={n} value={n}>
                    {n}%
                  </option>
                ))}
              </select>
            </label>
          </>
        ) : (
          <>
            <label className="settings-row">
              <span>{ui('界面语言')}</span>
              <select
                value={prefs.language}
                onChange={(e) => void save({ language: e.target.value as AppSettings['language'] })}
              >
                <option value="zh-CN">简体中文</option>
                <option value="en">English</option>
              </select>
            </label>
            <form
              className="settings-row"
              onSubmit={async (e) => {
                e.preventDefault()
                await save({ maxModelSteps: Number(limit) })
              }}
            >
              <label htmlFor="step-limit">{ui('每轮模型调用上限')}</label>
              <div className="setting-input">
                <input
                  id="step-limit"
                  type="number"
                  required
                  min={1}
                  step={1}
                  value={limit}
                  onChange={(e) => setLimit(e.target.value)}
                />
                <IconButton
                  label={ui('保存上限')}
                  type="submit"
                  disabled={limit === String(prefs.maxModelSteps)}
                >
                  <Check />
                </IconButton>
              </div>
            </form>
            <form className="settings-row" onSubmit={async e=>{
              e.preventDefault()
              await save({maxOutputTokens:Number(outputLimit)})
            }}>
              <label htmlFor="output-limit">{ui('单次普通调用输出上限（tokens）')}</label>
              <div className="setting-input">
                <input id="output-limit" type="number" required min={1} step={1} value={outputLimit} onChange={e=>setOutputLimit(e.target.value)}/>
                <IconButton label={ui('保存输出上限')} type="submit" disabled={outputLimit===String(prefs.maxOutputTokens)}><Check/></IconButton>
              </div>
            </form>
            <label className="settings-row">
              <span>{ui('发送快捷键')}</span>
              <select
                value={prefs.sendKey}
                onChange={(e) => void save({ sendKey: e.target.value as AppSettings['sendKey'] })}
              >
                <option value="enter">Enter</option>
                <option value="modifier">{/Mac/.test(navigator.platform) ? '⌘' : 'Ctrl'} + Enter</option>
              </select>
            </label>
            <label className="settings-row">
              <span>{ui('允许 agent 联网搜索与阅读')}</span>
              <input
                type="checkbox"
                role="switch"
                checked={prefs.webAccess}
                onChange={(e) => void save({ webAccess: e.target.checked })}
              />
            </label>
          </>
        )}
      </div>
    </section>
  )
}
