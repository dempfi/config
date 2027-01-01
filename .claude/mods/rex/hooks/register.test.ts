import { expect, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'
import type { Kept } from './names.ts'

const BILLING: Kept = { text: 'Billing', by: 'agent', session: 'Billing' }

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

type Rex = { tab?: string; pane?: string; lead?: string; kept?: Kept; named?: string; transport?: string; report?: { state: string; kind?: string; msg?: string } }

const RECORDS = [
  { pid: 10, sessionId: 'me', name: 'Mine' },
  { pid: 11, sessionId: 'w', name: 'Worker', status: 'idle' },
]

function world(on: On, screen: string, { tab = 'mine', pane = 'shell', lead, kept, named, transport = 'unix', report }: Rex = {}) {
  const block = (id: string, label: string) => ({ block_id: id, label, creator_name: TERMINAL, owner: 'client:app' })
  const mine = { layers: [{ blocks: [...(lead ? [block(lead, tab)] : []), block('block:mine', pane)] }] }
  const view = { ...VIEW, windows: VIEW.windows.map((window, index) => (index === 0 ? { ...window, ...mine, label: tab } : window)) }
  const stored = new Map<string, unknown>(kept ? [['name:me', kept]] : [])
  on('store.get', (_, e) => ({ value: stored.get(e.key) }))
  on('store.set', (_, e) => {
    stored.set(e.key, e.value)
    return { value: undefined }
  })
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

async function toldWith($: Engine, on: On, kind: 'composer' | 'task-notification') {
  const told: string[] = []
  on('prompt.submit', (_, e) => {
    told.push(...(e.context ?? []))
    return { text: e.text }
  })
  await $.prompt.submit({ text: 'fix the invoices', wait: false, origin: { kind } })
  return told.join()
}

test('a prompt in a tab with its default name tells the session to name itself', async ($, on) => {
  world(on, '', { tab: 'Window 00000001' })
  expect(await toldWith($, on, 'composer')).toContain('mcp__rex__name')
})

test('a message nobody typed brings no word about the name', async ($, on) => {
  world(on, '', { tab: 'billing' })
  expect(await toldWith($, on, 'task-notification')).toBe('')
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
  const sent = world(on, '', { tab: 'Billing', named: 'user', kept: BILLING })
  const ran = await call($, 'name', { name: 'paper draft' })
  expect(ran.deny).toContain('Mine')
  expect(sent).toEqual([])
})

test('a session whose names drifted apart before renames itself', async ($, on) => {
  const sent = world(on, '', { tab: 'Billing', named: 'user' })
  const ran = await call($, 'name', { name: 'invoices' })
  expect(ran.deny).toBe(undefined)
  expect(sent[0]).toBe('rex window rename -s block:mine window:00000001 Invoices')
})

test('a session renames itself after its own name reached Claude Code', async ($, on) => {
  const sent = world(on, '', { tab: 'Mine', named: 'user' })
  const ran = await call($, 'name', { name: 'billing' })
  expect(ran.deny).toBe(undefined)
  expect(sent[0]).toBe('rex window rename -s block:mine window:00000001 Billing')
})

test('a name of more than two words is refused', async ($, on) => {
  const sent = world(on, '', { tab: 'Mine' })
  const ran = await call($, 'name', { name: 'fix the invoices' })
  expect(ran.deny).toContain('one or two words')
  expect(sent).toEqual([])
})

test('a pane that lost the name gets it back while the tab still has it', async ($, on) => {
  on('classic.UserPromptSubmit', () => ({}))
  const sent = world(on, '', { tab: 'Mine', pane: 'shell', named: 'user' })
  await $.classic.UserPromptSubmit(PROMPT)
  expect(sent).toEqual(['rex block rename -s block:mine block:mine Mine'])
})

test('a session in a split beside another one names only its pane', async ($, on) => {
  const sent = world(on, '', { tab: 'Billing', pane: 'shell', lead: 'block:other' })
  await call($, 'name', { name: 'invoices' })
  expect(sent).toEqual(['rex block rename -s block:mine block:mine Invoices'])
})

test('the tab and pane take the name the user gave the session', async ($, on) => {
  on('classic.UserPromptSubmit', () => ({}))
  const sent = world(on, '', { tab: 'billing', named: 'user' })
  const told = await $.classic.UserPromptSubmit(PROMPT)
  expect(told.sessionTitle).toBe(undefined)
  expect(sent).toEqual(['rex window rename -s block:mine window:00000001 Mine', 'rex block rename -s block:mine block:mine Mine'])
})

test('a typed message has the session check its name', async ($, on) => {
  world(on, '', { tab: 'billing' })
  expect(await toldWith($, on, 'composer')).toContain('named billing')
})

test('a session the user named is not asked for another name', async ($, on) => {
  world(on, '', { tab: 'Billing', named: 'user', kept: BILLING })
  expect(await toldWith($, on, 'composer')).toBe('')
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

test('an opened tab runs its command and answers with the new pane', async ($, on) => {
  const sent = world(on, '')
  const ran = await call($, 'open', { where: 'tab', command: 'make', title: 'Build' })
  expect(ran.result).toBe('Opened tab pane block:new.')
  expect(sent[0]).toContain('"block_id":"block:new"')
  expect(sent[1]).toContain('block:new enter')
})
