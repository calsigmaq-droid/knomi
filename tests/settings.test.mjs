import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, realpath, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { Desktop } from '../dist/desktop.js'
import { runAgent } from '../dist/agent.js'
import { WebResearch, publicURL } from '../dist/web.js'
import { defaults, updateSettings } from '../dist/preferences.js'

const signal = new AbortController().signal
const model = {
  id: 'test',
  model: 'fixture',
  baseURL: 'http://127.0.0.1:9000',
  apiKey: '',
  contextWindow: 4096
}
function reply(delta, reason) {
  return new Response(
    'data: ' + JSON.stringify({ choices: [{ delta, finish_reason: reason }] }) + '\n\ndata: [DONE]\n\n'
  )
}
function useTool(id, name, args) {
  return reply(
    { tool_calls: [{ id, index: 0, type: 'function', function: { name, arguments: JSON.stringify(args) } }] },
    'tool_calls'
  )
}
test('preferences survive restart and existing workspace bindings stay account-scoped', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'knomi-prefs-')))
  let d = new Desktop(root, { emit() {} })
  assert.deepEqual(d.state().settings, defaults)
  const s = d.store.createSession('me', 'Existing conversation', 'demo')
  d.store.setPref('workspace/me/' + s.id, '/example/alpha')
  d.store.addProfile({ id: 'second', name: 'Second' })
  d.store.createSession('second', 'Private conversation', 'demo')
  await d.act({ type: 'foldProject', path: '/example/alpha' })
  await d.act({
    type: 'settings',
    patch: { language: 'en', theme: 'dark', maxModelSteps: 63, sendKey: 'modifier' }
  })
  await assert.rejects(d.act({ type: 'settings', patch: { maxModelSteps: 0 } }))
  assert.throws(() => updateSettings({ ...defaults }, { maxModelSteps: 2.5 }))
  d.store.close()
  d = new Desktop(root, { emit() {} })
  assert.equal(d.state().settings.maxModelSteps, 63)
  assert.deepEqual(d.state().projects, ['/example/alpha'])
  assert.deepEqual(d.state().foldedProjects, ['/example/alpha'])
  assert.equal(d.state().sessions[0].workspace, '/example/alpha')
  assert.ok(!JSON.stringify(d.store.archive('me', 'account')).includes('/example/alpha'))
  await d.act({ type: 'profile', id: 'second' })
  assert.deepEqual(d.state().projects, [])
  d.store.close()
})
test('default turn can finish on the 2000th model step; bounded context keeps complete tool pairs', async (t) => {
  let calls = 0,
    maxMessages = 0
  t.mock.method(globalThis, 'fetch', async (_url, opts) => {
    calls++
    const req = JSON.parse(opts.body)
    assert.ok(req.tools.some((t) => t.function.name === 'browser_read'))
    assert.ok(!req.tools.some((t) => t.function.name === 'write_file'))
    maxMessages = Math.max(maxMessages, req.messages.length)
    for (let i = 0; i < req.messages.length; i++)
      if (req.messages[i].role === 'tool')
        assert.equal(req.messages[i - 1].tool_calls[0].id, req.messages[i].tool_call_id)
    return calls < 2000
      ? useTool('id-' + calls, 'browser_read', { offset: 0 })
      : reply({ content: 'complete' }, 'stop')
  })
  const web = {
    read: async () => ({
      url: 'https://example.com',
      title: 'Fixture',
      text: 'sample '.repeat(200),
      offset: 0,
      nextOffset: null
    })
  }
  let result = ''
  await runAgent({
    prompt: 'fixture',
    history: [],
    memory: '',
    model,
    web,
    signal,
    approve: async () => false,
    onText: (t) => (result += t),
    onTool() {}
  })
  assert.equal(result, 'complete')
  assert.equal(calls, 2000)
  assert.ok(maxMessages < 100)
})
test('foreground and scheduled turns both honor the configured limit', async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'knomi-limits-'))),
    data = join(root, 'data'),
    project = join(root, 'source')
  await mkdir(data)
  await mkdir(project)
  const d = new Desktop(data, { emit() {}, chooseFolder: async () => project })
  let calls = 0
  t.mock.method(globalThis, 'fetch', async (_url,options) => {
    assert.equal(JSON.parse(options.body).max_tokens,calls<3?700:800)
    return useTool('f' + ++calls, 'list_files', { path: '.' })
  })
  await d.act({ type: 'workspace' })
  await d.act({ type: 'saveModel', config: model })
  await d.act({ type: 'settings', patch: { maxModelSteps: 3, maxOutputTokens:700, webAccess: false } })
  await d.act({ type: 'send', text: 'first' })
  for (let i = 0; i < 300 && d.state().busy; i++) await delay(10)
  assert.equal(calls, 3)
  assert.match(d.state().messages.at(-1).text, /单轮 3 次/)
  await d.act({ type: 'settings', patch: { maxModelSteps: 2, maxOutputTokens:800 } })
  await d.act({
    type: 'saveSchedule',
    task: {
      name: 'periodic',
      prompt: 'second',
      frequency: 'once',
      next: Date.now() - 10,
      minutes: 5,
      model: 'test',
      permission: 'ask'
    }
  })
  d.schedules.tick()
  for (let i = 0; i < 300 && d.state().schedules[0].status === '运行中'; i++) await delay(10)
  assert.equal(calls, 5)
  assert.match(d.state().schedules[0].status, /单轮 2 次/)
  d.store.close()
})
test('search fallback, public URL policy, readable page and cursor share the model tool path without a workspace', async (t) => {
  const visited = [],
    shown = [],
    traces = []
  const url = 'https://example.org/docs'
  const web = new WebResearch(
    (p) => shown.push(p.url),
    undefined,
    async (target) => {
      visited.push(target.hostname)
      if (target.hostname === 'html.duckduckgo.com')
        return { url: target.href, type: 'text/html', body: '<p>No results</p>' }
      if (target.hostname === 'www.bing.com')
        return {
          url: target.href,
          type: 'application/rss+xml',
          body:
            '<rss><channel><item><title>Docs</title><link>' +
            url +
            '</link><description>Reference</description></item></channel></rss>'
        }
      return {
        url,
        type: 'text/html',
        body: '<html><head><title>Reference</title></head><body><nav>Skip navigation</nav><main><p>Visible manual</p><script>hidden()</script></main></body></html>'
      }
    }
  )
  let calls = 0
  t.mock.method(globalThis, 'fetch', async (_u, options) => {
    const req = JSON.parse(options.body),
      last = req.messages.at(-1)
    switch (++calls) {
      case 1:
        return useTool('s', 'web_search', { query: 'manual' })
      case 2:
        assert.match(last.content, /example\.org/)
        return useTool('o', 'browser_open', { url })
      case 3:
        assert.match(last.content, /Visible manual/)
        return useTool('r', 'browser_read', { offset: 0 })
      default:
        assert.ok(!last.content.includes('hidden()'))
        return reply({ content: 'done' }, 'stop')
    }
  })
  await runAgent({
    model,
    web,
    signal,
    prompt: 'documentation',
    history: [],
    memory: '',
    approve: async () => false,
    onText() {},
    onTool: (text) => traces.push(text)
  })
  assert.equal(traces.length, 3)
  assert.deepEqual(shown, [url])
  assert.deepEqual(visited, ['html.duckduckgo.com', 'www.bing.com', 'example.org'])
  for (const bad of [
    'file:///etc/hosts',
    'http://127.0.0.1',
    'http://[::1]',
    'http://192.168.1.1',
    'https://user:pw@example.org'
  ])
    assert.throws(() => publicURL(bad))
})
