import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'
import type { Layout } from './rex.ts'

type Engine = Parameters<TestBody>[0]
type On = Parameters<TestBody>[1]

const HOME = '/home'
const SESSION = 'session:1'
const TERMINAL = 'com.superlogical.terminal'
const DIALOG = ' Do you want to proceed?\n ❯ 1. Yes\n   2. No\n'

const VIEW = {
  session_id: SESSION,
  label: 'lantern',
  active_window_id: 'window:1',
  windows: ['mine', 'worker'].map((name, index) => ({
    window_id: `window:0000000${index + 1}`,
    label: name,
    focused_block_id: `block:${name}`,
    layers: [{ blocks: [{ block_id: `block:${name}`, creator_name: TERMINAL, owner: 'client:app' }] }],
  })),
}

type Rex = { tab?: string; named?: string; transport?: string; report?: { state: string; kind?: string; msg?: string } }

const RECORDS = [
  { pid: 10, sessionId: 'me', name: 'Mine' },
  { pid: 11, sessionId: 'w', name: 'Worker', status: 'idle' },
]

function world(on: On, screen: string, { tab = 'mine', named, transport = 'unix', report }: Rex = {}) {
  const view = { ...VIEW, windows: VIEW.windows.map((window, index) => (index === 0 ? { ...window, label: tab } : window)) }
  const client = { client_id: 'client:app', info: { kind: 'app' }, principal: { transport }, session_ids: [SESSION] }
  const sent: string[] = []
  const pidOf = (argv: readonly string[]) => (argv.includes('block:mine') ? 10 : 11)
  const answer = (argv: readonly string[]) => {
    const line = argv.join(' ')
    if (line.startsWith('ps ')) return RECORDS.map(record => `${record.pid} ttys0${record.pid} claude`).join('\n')
    if (line.startsWith('lsappinfo info')) return 'bundleID="com.superlogical.rex"'
    if (line.includes(' do -s ')) return JSON.stringify(report)
    if (line.endsWith(' program_status')) return JSON.stringify({ records: report ? [report] : [] })
    if (line.includes('client ls')) return JSON.stringify({ clients: [client] })
    if (line.includes('session inspect')) return JSON.stringify(view)
    if (line.endsWith('ls --json')) return JSON.stringify({ sessions: [{ session_id: SESSION }] })
    if (line.endsWith(' process')) return JSON.stringify({ foreground: { pid: pidOf(argv), cwd: '/x/app' } })
    if (line.endsWith(' title')) return JSON.stringify({ title: 'a title' })
    if (line.endsWith(' size')) return JSON.stringify({ rows: 10 })
    if (line.includes(' capture ')) return screen
    if (line.includes(' window new ')) return JSON.stringify({ block_ids: ['block:new'] })
    if (argv[0] === 'rex' || argv[0] === 'open') sent.push(line.replace('rex --autostart=false ', 'rex '))
    return ''
  }
  on('env.get', (_, e) => ({ value: { HOME, REX_BLOCK: 'block:mine' }[e.name] }))
  on('session.id', () => ({ value: 'me' }))
  on('session.cwd', () => ({ value: '/x/app' }))
  on('fs.list', () => ({
    value: RECORDS.map(record => ({ name: `${record.pid}.json`, kind: 'file' as const, size: 1, mtimeMs: 1, isLink: false })),
  }))
  on('fs.read', (_, e) => ({
    value: JSON.stringify({ ...RECORDS.find(record => e.path.endsWith(`/${record.pid}.json`)), nameSource: named }),
  }))
  on('process.run', (_, e) => ({
    value: { exitCode: 0, stdout: answer(e.argv), stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
  }))
  return sent
}

function call($: Engine, name: string, args: Record<string, unknown>) {
  return $.tool.call({ tool: `mcp__rex__${name}`, ...args } as Parameters<Engine['tool']['call']>[0])
}

test('text is pasted into another session and then entered', async ($, on) => {
  const sent = world(on, 'ready')
  await call($, 'type', { pane: 'Worker', text: 'one\ntwo', enter: true })
  expect(sent.length).toBe(2)
  expect(sent[0]).toContain('"type":"paste","payload":{"text":"one\\ntwo"}')
  expect(sent[1]).toBe('rex send-key -s session:1 -b block:worker enter')
})

test('nothing is typed into the pane this session runs in', async ($, on) => {
  const sent = world(on, 'ready')
  const ran = await call($, 'type', { pane: 'Mine', text: 'hello', evenIfFocused: true })
  expect(ran.deny).toContain('this session runs in')
  expect(sent).toEqual([])
})

test('a permission dialog is answered only with the approval of the user', async ($, on) => {
  const sent = world(on, DIALOG)
  const refused = await call($, 'key', { pane: 'Worker', key: '1' })
  expect(refused.deny).toContain('permission dialog')
  expect(sent).toEqual([])
  await call($, 'key', { pane: 'Worker', key: '1', userApproved: true })
  expect(sent).toEqual(['rex send-key -s session:1 -b block:worker 1'])
})

test('a pane that reports a permission request is not typed into, whatever its screen shows', async ($, on) => {
  const sent = world(on, 'an unfamiliar dialog', { report: { state: 'blocked', kind: 'permission' } })
  const refused = await call($, 'type', { pane: 'Worker', text: 'yes', enter: true })
  expect(refused.deny).toContain('permission dialog')
  expect(sent).toEqual([])
})

test('waiting for a session answers with how it stopped', async ($, on) => {
  world(on, '', { report: { state: 'blocked', kind: 'question', msg: 'pick a plan' } })
  const ran = await call($, 'wait', { pane: 'Worker', idle: true })
  expect(ran.result).toContain('blocked on question: pick a plan')
  expect(ran.result).toContain('stopped working')
})

test('a wait that runs out says the session still works', async ($, on) => {
  world(on, '', { report: { state: 'working' } })
  const ran = await call($, 'wait', { pane: 'Worker', idle: true, timeout: 5 })
  expect(ran.result).toContain('still working after 5s')
})

test('a file opens on this Mac when the user sits at it', async ($, on) => {
  const here = world(on, '')
  await call($, 'show', { target: '/x/plan.pdf' })
  expect(here).toEqual(['open /x/plan.pdf'])
})

test('a file opens on the computer of a user who views the session remotely', async ($, on) => {
  const sent = world(on, '', { transport: 'tcp' })
  await call($, 'show', { target: '/x/plan.pdf' })
  expect(sent).toEqual(['rex open /x/plan.pdf'])
})

const PROMPT = { prompt: 'fix the invoices' } as Parameters<Engine['classic']['UserPromptSubmit']>[0]

test('a prompt in a tab with its default name tells the session to name itself', async ($, on) => {
  on('classic.UserPromptSubmit', () => ({}))
  world(on, '', { tab: 'Window 00000001' })
  const told = await $.classic.UserPromptSubmit(PROMPT)
  expect(told.additionalContext?.join()).toContain('mcp__rex__name')
})

test('a session that names itself names its tab and pane', async ($, on) => {
  const sent = world(on, '', { tab: 'Window 00000001' })
  const ran = await call($, 'name', { name: 'billing' })
  expect(ran.result).toContain('Billing')
  expect(sent).toEqual(['rex window rename -s block:mine window:00000001 Billing', 'rex block rename -s block:mine block:mine Billing'])
})

test('a new name keeps the color of the tab', async ($, on) => {
  const sent = world(on, '', { tab: '🔵 billing' })
  await call($, 'name', { name: 'paper draft' })
  expect(sent[0]).toBe('rex window rename -s block:mine window:00000001 🔵 Paper draft')
})

test('a name the user gave the session stays', async ($, on) => {
  const sent = world(on, '', { tab: 'Mine', named: 'user' })
  const ran = await call($, 'name', { name: 'billing' })
  expect(ran.deny).toContain('Mine')
  expect(sent).toEqual([])
})

test('the tab and pane take the name the user gave the session', async ($, on) => {
  on('classic.UserPromptSubmit', () => ({}))
  const sent = world(on, '', { tab: 'billing', named: 'user' })
  const told = await $.classic.UserPromptSubmit(PROMPT)
  expect(told.sessionTitle).toBe(undefined)
  expect(sent).toEqual(['rex window rename -s block:mine window:00000001 Mine', 'rex block rename -s block:mine block:mine Mine'])
})

test('a named tab is left alone', async ($, on) => {
  on('classic.UserPromptSubmit', () => ({}))
  world(on, '', { tab: 'billing' })
  const told = await $.classic.UserPromptSubmit(PROMPT)
  expect(told.additionalContext).toBe(undefined)
})

test('the session takes the name of its tab', async ($, on) => {
  on('classic.UserPromptSubmit', () => ({}))
  world(on, '', { tab: 'billing' })
  const told = await $.classic.UserPromptSubmit(PROMPT)
  expect(told.sessionTitle).toBe('billing')
})

test('the session name leaves out the color of the tab', async ($, on) => {
  on('classic.UserPromptSubmit', () => ({}))
  world(on, '', { tab: '🔵 billing' })
  const told = await $.classic.UserPromptSubmit(PROMPT)
  expect(told.sessionTitle).toBe('billing')
})

test('a tab with its default name gives the session no name', async ($, on) => {
  on('classic.UserPromptSubmit', () => ({}))
  world(on, '', { tab: 'Window 00000001' })
  const told = await $.classic.UserPromptSubmit(PROMPT)
  expect(told.sessionTitle).toBe(undefined)
})

const MINUTE = 60_000
let opened = 0

function columnLayout([first, ...rest]: string[], y = 0): Layout {
  const height = 1 - y
  const top: Layout = { rect: [0.65, y, 0.35, rest.length ? height / 2 : height], block_id: first ?? '' }
  return rest.length ? { rect: [0.65, y, 0.35, height], split: { before: top, after: columnLayout(rest, y + height / 2) } } : top
}

function tabLayout(column: string[]): Layout {
  return column.length
    ? { rect: [0, 0, 1, 1], split: { before: { rect: [0, 0, 0.65, 1], block_id: 'block:mine' }, after: columnLayout(column) } }
    : { rect: [0, 0, 1, 1], block_id: 'block:mine' }
}

function helperWorld(on: On, env: Record<string, string> = { REX_BLOCK: 'block:mine' }, beside: string[] = []) {
  const clock = mock.clock(on)
  const outputs = new Map<string, string>()
  const panes: { id: string; argv: readonly string[] }[] = []
  const closed: string[] = []
  const answer = (argv: readonly string[]) => {
    const line = argv.join(' ')
    if (argv[0] === 'tail') return outputs.get(argv.at(-1) ?? '') ?? ''
    if (line.endsWith(' process')) return JSON.stringify({ foreground: { pid: 10, cwd: '/x/app' } })
    if (line.includes('session inspect')) {
      const column = [...beside, ...panes.map(pane => pane.id)]
      const blocks = ['block:mine', ...column].map(block_id => ({ block_id, creator_name: TERMINAL }))
      return JSON.stringify({ ...VIEW, windows: [{ ...VIEW.windows[0], layers: [{ layout: tabLayout(column), blocks }] }] })
    }
    if (line.includes(' split ')) {
      const id = `block:helper${++opened}`
      panes.push({ id, argv })
      return JSON.stringify({ block_ids: [id] })
    }
    if (line.includes('block close')) {
      const id = argv.at(-1) ?? ''
      closed.push(id)
      panes.splice(panes.findIndex(pane => pane.id === id), 1)
    }
    return ''
  }
  mock.env(on, { HOME, ...env })
  on('session.id', () => ({ value: 'me' }))
  on('session.info', () => ({ value: { transcriptPath: '/x/me.jsonl' } as never }))
  on('fs.list', () => ({ value: [{ name: '10.json', kind: 'file' as const, size: 1, mtimeMs: 1, isLink: false }] }))
  on('fs.read', () => ({ value: JSON.stringify(RECORDS[0]) }))
  on('process.run', (_, e) => ({
    value: { exitCode: 0, stdout: answer(e.argv), stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
  }))
  on('tool.call', { tool: 'Bash' }, (_, e) => ({
    result: { stdout: '', stderr: '', interrupted: false, backgroundTaskId: 'b1', backgroundOutputPath: `/x/${e.description}.output` },
  }))
  on('agent.spawn', () => ({ model: 'sonnet', agentId: 'a1' }))
  return { clock, outputs, panes, closed }
}

function launch($: Engine, command: string, description: string) {
  return $.tool.call({ tool: 'Bash', command, description, run_in_background: true })
}

function spawn($: Engine) {
  return $.agent.spawn({ tool_use_id: 't1', prompt: 'look', description: 'Look', subagentType: 'Explore' } as Parameters<Engine['agent']['spawn']>[0])
}

test('a command still running after a minute shows its output beside the agent, without taking the focus', async ($, on) => {
  const { clock, outputs, panes } = helperWorld(on)
  await launch($, 'npm test', 'suite')
  outputs.set('/x/suite.output', '12 pass\n')
  await clock.advance(MINUTE - 1)
  expect(panes).toEqual([])
  await clock.advance(1)
  expect(panes.length).toBe(1)
  const line = panes[0]?.argv.join(' ')
  expect(line).toContain('-b block:mine --split=right')
  expect(line).toContain('--label tests --focus=false')
  expect(line).toContain('/x/suite.output')
})

test('a command that ended within a minute opens nothing', async ($, on) => {
  const { clock, outputs, panes } = helperWorld(on)
  await launch($, 'npm test', 'suite')
  outputs.set('/x/suite.output', '12 pass\n\n[exited with code 0]\n')
  await clock.advance(5 * MINUTE)
  expect(panes).toEqual([])
})

test('a silent command opens its pane once it prints', async ($, on) => {
  const { clock, outputs, panes } = helperWorld(on)
  await launch($, 'npm run build', 'bundle')
  await clock.advance(2 * MINUTE)
  expect(panes).toEqual([])
  outputs.set('/x/bundle.output', 'bundling\n')
  await clock.advance(MINUTE)
  expect(panes.length).toBe(1)
})

test('subagents started together share one pane, and a long command goes below it', async ($, on) => {
  const { clock, outputs, panes } = helperWorld(on)
  await Promise.all([spawn($), spawn($)])
  await clock.settle()
  expect(panes.length).toBe(1)
  expect(panes[0]?.argv.join(' ')).toContain('/x/me/subagents')
  await launch($, 'npm test', 'suite')
  outputs.set('/x/suite.output', '12 pass\n')
  await clock.advance(MINUTE)
  expect(panes[1]?.argv.join(' ')).toContain(`-b ${panes[0]?.id} --split=below`)
})

test('subagents join the column a dev server already stands in', async ($, on) => {
  const { clock, panes } = helperWorld(on, { REX_BLOCK: 'block:mine' }, ['block:server'])
  await spawn($)
  await clock.settle()
  expect(panes[0]?.argv.join(' ')).toContain('-b block:server --split=below')
})

test('a failed run gives its place to the next long command',async ($, on) => {
  const { clock, outputs, panes, closed } = helperWorld(on)
  await launch($, 'npm test', 'first')
  outputs.set('/x/first.output', 'boom\n')
  await clock.advance(MINUTE)
  const failed = panes[0]?.id
  outputs.set('/x/first.output', 'boom\n\n[exited with code 1]\n')
  await launch($, 'npm test', 'second')
  outputs.set('/x/second.output', 'going\n')
  await clock.advance(MINUTE)
  expect(closed).toEqual([failed])
  expect(panes.length).toBe(1)
  expect(panes[0]?.argv.join(' ')).toContain('-b block:mine --split=right')
})

test('outside Rex no pane opens', async ($, on) => {
  const { clock, outputs, panes } = helperWorld(on, {})
  await spawn($)
  await launch($, 'npm test', 'suite')
  outputs.set('/x/suite.output', '12 pass\n')
  await clock.advance(MINUTE)
  expect(panes).toEqual([])
})

test('an opened tab runs its command and answers with the new pane', async ($, on) => {
  const sent = world(on, '')
  const ran = await call($, 'open', { where: 'tab', command: 'make', title: 'Build' })
  expect(ran.result).toBe('Opened tab pane block:new.')
  expect(sent[0]).toContain('"block_id":"block:new"')
  expect(sent[1]).toContain('block:new enter')
})
