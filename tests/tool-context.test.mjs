import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import { Desktop } from '../dist/desktop.js'
import { Store } from '../dist/store.js'
import { message } from '../dist/agent.js'
import { prepareContext, prepareHistory } from '../dist/context.js'
import { ToolContext, MAX_OLD_TOOL_TOKENS } from '../dist/tool-context.js'
import { defaults, updateSettings } from '../dist/preferences.js'

const call = (id, path) => ({
  id,
  type: 'function',
  function: { name: 'read_file', arguments: JSON.stringify({ path }) }
})
const result = (id, name, args) => ({
  id,
  type: 'function',
  function: { name, arguments: JSON.stringify(args) }
})
const stream = (delta, reason) =>
  new Response(
    'data: ' + JSON.stringify({ choices: [{ delta, finish_reason: reason }] }) + '\n\ndata: [DONE]\n\n'
  )
const request = (...calls) => stream({ tool_calls: calls.map((c, index) => ({ ...c, index })) }, 'tool_calls')
const complete = () => stream({ content: 'Verified.' }, 'stop')
async function idle(d) {
  for (let i = 0; i < 400; i++) {
    if (!d.state().busy) return
    await delay(8)
  }
  throw Error('Turn timed out')
}

test('outgoing requests keep only the newest complete batch raw, resolve omitted evidence on demand, and preserve the transcript', async (t) => {
  const tmp = await realpath(await mkdtemp(join(tmpdir(), 'knomi-context-'))),
    project = join(tmp, 'repo'),
    data = join(tmp, 'profile')
  await mkdir(project)
  await mkdir(data)
  const a = 'export function alpha() {}\n' + 'a'.repeat(28000) + 'UNIQUE_EVIDENCE' + 'z'.repeat(10000)
  const b = 'b'.repeat(30000) + 'END_B',
    c = 'c'.repeat(22000) + 'END_C'
  for (const [name, text] of [
    ['a.ts', a],
    ['b.ts', b],
    ['c.ts', c]
  ])
    await writeFile(join(project, name), text)
  let d = new Desktop(data, { emit() {}, chooseFolder: async () => project })
  await d.act({ type: 'workspace' })
  await d.act({
    type: 'saveModel',
    config: { id: 'fixture', model: 'fixture', baseURL: 'http://127.0.0.1:9001', apiKey: '' }
  })
  let count = 0,
    ref = '',
    firstSession = ''
  t.mock.method(globalThis, 'fetch', async (_url, opts) => {
    const payload = JSON.parse(opts.body),
      ms = payload.messages,
      last = ms.at(-1)
    assert.equal(payload.max_tokens, count < 4 ? 20000 : 12000)
    switch (++count) {
      case 1:
        return request(call('a', 'a.ts'), call('b', 'b.ts'))
      case 2:
        assert.deepEqual(
          ms.slice(-2).map((m) => [m.tool_call_id, m.content]),
          [
            ['a', a],
            ['b', b]
          ]
        )
        return request(call('c', 'c.ts'))
      case 3: {
        assert.equal(last.content, c)
        assert.ok(!JSON.stringify(ms).includes('UNIQUE_EVIDENCE'))
        const receipt = JSON.parse(ms.find((m) => m.tool_call_id === 'a').content)
        assert.ok(receipt.archived && receipt.ref)
        assert.equal(receipt.chars, a.length)
        ref = receipt.ref
        return request(
          result('page', 'read_tool_result', { ref, offset: a.indexOf('UNIQUE_EVIDENCE'), limit: 15 })
        )
      }
      case 4:
        assert.equal(JSON.parse(last.content).text, 'UNIQUE_EVIDENCE')
        assert.ok(!JSON.stringify(ms).includes(c))
        return complete()
      case 5:
        assert.ok(!JSON.stringify(ms).includes('UNIQUE_EVIDENCE'))
        return request(result('lookup', 'read_tool_result', { query: 'a.ts' }))
      case 6:
        assert.ok(JSON.parse(last.content).results.some((r) => r.ref === ref))
        return request(result('again', 'read_tool_result', { ref, offset: 0, limit: 10 }))
      case 7:
        assert.equal(JSON.parse(last.content).text, a.slice(0, 10))
        return complete()
      default:
        throw Error('Unexpected request')
    }
  })
  try {
    await d.act({ type: 'send', text: 'Inspect the fixtures' })
    await idle(d)
    let s = d.state()
    firstSession = s.selected
    assert.equal(s.messages.at(-1).state, 'done')
    assert.equal(count, 4)
    assert.ok(s.context.toolContext.olderTokens <= 2048)
    assert.ok(s.messages.some((m) => m.text.endsWith(a)))
    assert.ok(!JSON.stringify(d.store.messages('me', firstSession, 'model')).includes('UNIQUE_EVIDENCE'))
    await d.act({ type: 'settings', patch: { maxOutputTokens: 12000 } })
    d.store.close()
    d = new Desktop(data, { emit() {} })
    await d.act({ type: 'send', text: 'Find the old sample' })
    await idle(d)
    s = d.state()
    assert.equal(s.messages.at(-1).state, 'done')
    assert.equal(count, 7)
    assert.equal(s.context.reserve, 12000)
    assert.throws(() => d.store.toolResult('me', 'other-session', { ref }), /找不到/)
    assert.throws(() => d.store.toolResult('another-profile', firstSession, { ref }), /找不到/)
    assert.throws(() => d.store.toolResult('me', firstSession, { ref, limit: 1e8 }), /无效/)
  } finally {
    d.store.close()
  }
})
test('wide batches, repeated call IDs, old reasoning and write arguments cannot defeat the receipt budget', () => {
  const p = new ToolContext()
  let active = [{ role: 'user', content: 'task' }]
  const history = prepareHistory([])
  for (let step = 0; step < 80; step++) {
    const calls = [call('same-id', 'a.ts'), call('other', 'b.ts')],
      texts = calls.map((_, j) => String(step) + '-' + j + 'x'.repeat(30000))
    if (step === 35)
      calls[0].function.arguments = JSON.stringify({ path: 'a.ts', content: 'SECRETLY_LARGE'.repeat(500) })
    active.push(
      {
        role: 'assistant',
        content: null,
        tool_calls: calls,
        ...(step === 35 ? { reasoning_content: 'old reasoning '.repeat(1000) } : {})
      },
      ...calls.map((c, j) => p.result(c, texts[j], j ? 'b.ts' : 'a.ts', false, 'r-' + step + '-' + j))
    )
    const ctx = prepareContext('sys', history, active, 300000, true, undefined, false, 20000, p)
    assert.ok(ctx.info.toolContext.olderTokens <= MAX_OLD_TOOL_TOKENS)
    assert.deepEqual(
      ctx.messages.slice(-2).map((m) => m.content),
      texts
    )
    const old = ctx.messages.slice(0, -3)
    for (const row of old.filter((m) => m.role === 'tool'))
      assert.equal(JSON.parse(row.content).archived, true)
    if (step > 35) assert.ok(!JSON.stringify(old).includes('SECRETLY_LARGE'))
    active = ctx.active
  }
})
test('oversized latest batch pages the large output, preserves the small output and pairs all IDs', () => {
  const p = new ToolContext(),
    calls = [call('big', 'large.ts'), call('ok', 'small.ts')]
  const active = [
    { role: 'user', content: 'task' },
    { role: 'assistant', content: null, tool_calls: calls },
    p.result(calls[0], 'L'.repeat(80000), 'large.ts', false, 'stored-large'),
    p.result(calls[1], 'unchanged', 'small.ts', false, 'stored-small')
  ]
  const ctx = prepareContext('sys', [], active, 8192, false, undefined, false, 1000, p)
  assert.deepEqual(
    ctx.messages.slice(-2).map((m) => m.tool_call_id),
    ['big', 'ok']
  )
  assert.equal(JSON.parse(ctx.messages.at(-2).content).ref, 'stored-large')
  assert.equal(ctx.messages.at(-1).content, 'unchanged')
  assert.deepEqual(ctx.info.toolContext, {
    olderTokens: 0,
    olderResults: 0,
    latestResults: 2,
    pagedResults: 1
  })
  assert.equal(ctx.info.reserve, 1000)
  const tiny = prepareContext('sys', [], [{ role: 'user', content: 'hello' }], 4096, false)
  assert.ok(tiny.info.used + tiny.info.reserve <= 4096 && tiny.info.reserve < 20000)
})
test('failed turns expose recoverable references without raw text, and old default settings migrate only once', async () => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'knomi-upgrade-')))
  const d = new Desktop(dir, { emit() {} })
  try {
    d.store.setPref('appSettings', JSON.stringify({ maxModelSteps: 1000, theme: 'dark' }))
    assert.equal(d.settings.maxModelSteps, 2000)
    assert.equal(d.settings.maxOutputTokens, 20000)
    await d.act({ type: 'settings', patch: { maxModelSteps: 1000 } })
    assert.equal(d.settings.maxModelSteps, 1000)
    d.store.setPref('appSettings', JSON.stringify({ maxModelSteps: 42 }))
    assert.equal(d.settings.maxModelSteps, 42)
    assert.equal(d.settings.maxOutputTokens, defaults.maxOutputTokens)
    for (const v of [0, -1, 3.5]) assert.throws(() => updateSettings({ ...defaults }, { maxOutputTokens: v }))
    const s = d.store.createSession('me', 'interrupted', 'demo'),
      u = message('t', 1, 0, 'user', 'inspect'),
      log = message('t', 1, 1, 'tool', 'read_file · sample\nContent🧩middle'),
      reply = { ...message('t', 1, 2, 'assistant', 'partial'), state: 'error' }
    for (const m of [u, log, reply]) d.store.putMessage('me', s.id, m)
    const page = JSON.parse(d.store.toolResult('me', s.id, { ref: log.id, offset: 7, limit: 1 }))
    assert.equal(page.text, '🧩')
    assert.equal(page.nextOffset, 9)
    const resumed = prepareContext(
      'sys',
      d.store.messages('me', s.id, 'model'),
      [{ role: 'user', content: 'continue' }],
      300000,
      false
    )
    assert.ok(JSON.stringify(resumed.messages).includes(log.id))
    assert.ok(!JSON.stringify(resumed.messages).includes('Content🧩'))
  } finally {
    d.store.close()
  }
})
