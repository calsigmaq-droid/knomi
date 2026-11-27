import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { defaults, nextZoom, updateSettings, zoomShortcut, zoomLevels } from '../dist/preferences.js'
import { paneSizes } from '../dist/ui/pane-layout.js'
import { DEFAULT_CONTEXT_WINDOW } from '../dist/limits.js'
import { validateModel } from '../dist/config.js'
import { Desktop } from '../dist/desktop.js'
import { decodeArchive, encodeArchive } from '../dist/archive.js'
import { Store } from '../dist/store.js'
const example = { id: 'fixture', model: 'example', baseURL: 'http://127.0.0.1:9000', apiKey: '' }
test('300k is inherited, custom windows are retained, and both platforms normalize browser zoom keys', () => {
  assert.equal(DEFAULT_CONTEXT_WINDOW, 300000)
  assert.equal(validateModel(example).contextWindow, 300000)
  assert.equal(validateModel({ ...example, contextWindow: 32768 }).contextWindow, 32768)
  for (const [platform, mod] of [
    ['darwin', { meta: true }],
    ['win32', { control: true }],
    ['linux', { control: true }]
  ]) {
    for (const [key, expected] of [
      ['+', 'in'],
      ['=', 'in'],
      ['-', 'out'],
      ['0', 'reset']
    ])
      assert.equal(zoomShortcut({ type: 'keyDown', key, ...mod }, platform), expected)
    assert.equal(zoomShortcut({ type: 'keyUp', key: '+', ...mod }, platform), undefined)
    assert.equal(zoomShortcut({ type: 'keyDown', key: '+', alt: true, ...mod }, platform), undefined)
  }
  assert.equal(nextZoom(110, 'reset'), 100)
  assert.equal(nextZoom(100, 'in'), 110)
  assert.equal(nextZoom(zoomLevels.at(-1), 'in'), zoomLevels.at(-1))
  assert.throws(() => updateSettings({ ...defaults }, { sidebarWidth: -1 }))
  for (const w of [270, 760, 1220, 2000]) {
    const sizes = paneSizes(w, false, true, 10000, 10000)
    assert.ok(sizes.sidebarWidth.value + sizes.detailWidth.value < w)
    assert.ok(sizes.sidebarWidth.value >= sizes.sidebarWidth.min)
  }
})
test('tool-step narration and provider-supplied reasoning survive restart and export outside the final answer', async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'knomi-journal-'))),
    dir = join(root, 'app'),
    project = join(root, 'repo')
  await mkdir(dir)
  await mkdir(project)
  let d = new Desktop(dir, { emit() {}, chooseFolder: async () => project })
  await d.act({ type: 'workspace' })
  await d.act({ type: 'saveModel', config: example })
  let calls = 0
  const event = (delta, finish_reason) =>
    'data: ' + JSON.stringify({ choices: [{ delta, finish_reason }] }) + '\n\n'
  t.mock.method(globalThis, 'fetch', async (_url, opts) => {
    const body = JSON.parse(opts.body)
    assert.match(body.messages[0].content, /When a question would benefit from project knowledge/)
    const output =
      ++calls === 1
        ? event({ reasoning_summary: 'Public provider summary' }, null) +
          event({ content: 'I will inspect the directory.' }, null) +
          event(
            { tool_calls: [{ index: 0, id: 'c1', function: { name: 'list_files', arguments: '{}' } }] },
            'tool_calls'
          )
        : event({ content: 'Final answer.' }, 'stop') +
          'data: {"choices":[],"usage":{"prompt_tokens":1234,"completion_tokens":56}}\n\n'
    return new Response(output + 'data: [DONE]\n\n')
  })
  await d.act({ type: 'send', text: 'Inspect the project' })
  for (let i = 0; i < 200 && d.state().busy; i++) await delay(10)
  const s = d.state()
  assert.equal(s.messages.at(-1).text, 'Final answer.')
  assert.deepEqual(
    s.messages.filter((m) => m.role === 'tool').map((m) => m.activity ?? 'tool'),
    ['reasoning', 'progress', 'tool']
  )
  assert.equal(s.context.used, 1290)
  assert.equal(s.context.measured, true)
  const original = d.store.archive('me', 'session', s.selected)
  assert.deepEqual(decodeArchive(encodeArchive(original, 'md')), original)
  d.store.close()
  d = new Desktop(dir, { emit() {} })
  assert.equal(d.state().messages.find((m) => m.activity === 'reasoning').text, 'Public provider summary')
  assert.deepEqual(d.state().liveTurns, {})
  d.store.close()
})
test('ChatGPT active branch, Claude JSON and portable role/content text imports are deterministic', () => {
  const store = new Store(':memory:')
  const node = (role, text, parent) => ({ parent, message: { author: { role }, content: { parts: [text] } } })
  const chat = {
    id: 'conversation',
    title: 'Notes',
    current_node: 'end',
    mapping: {
      root: { parent: null },
      sys: node('system', 'private system message', 'root'),
      q: node('user', 'Question', 'sys'),
      old: node('assistant', 'sibling', 'q'),
      end: node('assistant', 'Current answer', 'q')
    }
  }
  const samples = [
    [chat],
    [
      {
        uuid: 'source-id',
        name: 'Claude conversation',
        chat_messages: [
          { uuid: 'u', sender: 'human', text: 'Q' },
          { uuid: 'a', sender: 'assistant', content: [{ type: 'text', text: 'A' }] }
        ]
      }
    ],
    {
      messages: [
        { role: 'user', content: 'OpenAI user' },
        { role: 'assistant', content: [{ type: 'text', text: 'OpenAI answer' }] }
      ]
    }
  ]
  for (const sample of samples) {
    const data = decodeArchive(JSON.stringify(sample)),
      first = store.import(data, 'me', 'merge')
    assert.equal(first.messages, 2)
    assert.equal(store.import(decodeArchive(JSON.stringify(sample)), 'me', 'merge').skipped, 2)
  }
  assert.equal(store.sessions('me').length, 3)
  const g = decodeArchive(JSON.stringify([chat]))
  assert.deepEqual(
    g.profiles[0].sessions[0].messages.map((m) => m.text),
    ['Question', 'Current answer']
  )
  chat.mapping.end.parent = 'end'
  assert.throws(() => decodeArchive(JSON.stringify([chat])), /分支/)
  store.close()
})
