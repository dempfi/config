import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'
import type { Outcome, Server } from './servers.ts'

type Engine = Parameters<TestBody>[0]
type On = Parameters<TestBody>[1]

type World = {
  files: Map<string, string>
  servers: Server[]
  outside: number[]
  sent: string[]
  opened: { tab: string; cwd: string; focus: string }[]
  closed: string[]
  outcome: Outcome['state']
  screen: string
  bash: string[]
}

const TRY = 'mcp__try__try'
const RUNNING: Server = { port: 5173, address: '0.0.0.0', pid: 41, name: 'node', cwd: '/repo/apps/web', tab: 'dev server', pane: 'block:dev' }

function world(on: On, env: Record<string, string> = { REX_BLOCK: 'block:own' }): World {
  const w: World = { files: new Map(), servers: [], outside: [], sent: [], opened: [], closed: [], outcome: 'ready', screen: '', bash: [] }
  w.files.set('/repo/package.json', JSON.stringify({ name: 'repo', scripts: { dev: 'vite dev' }, workspaces: ['apps/*'] }))
  w.files.set('/repo/apps/api/package.json', JSON.stringify({ name: '@repo/api', scripts: { dev: 'wrangler dev' } }))

  mock.env(on, env)
  on('session.cwd', () => ({ value: '/repo' }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('tool.register', (_, e) => ({ value: { tool: `mcp__try__${e.name}` } }))
  on('tool.call', (_, e) => {
    if ('command' in e && typeof e.command === 'string') w.bash.push(e.command)
    return { result: {} }
  })
  on('fs.read', (_, e) => {
    const text = w.files.get(e.path)
    if (text === undefined) throw new Error(`ENOENT ${e.path}`)
    return { value: text }
  })
  on('fs.list', (_, e) => {
    const dir = `${e.path ?? ''}/`
    const names = new Set([...w.files.keys()].filter(path => path.startsWith(dir)).map(path => path.slice(dir.length).split('/')[0] ?? ''))
    return { value: [...names].map(name => ({ name, kind: 'dir' as const, size: 0, mtimeMs: 0, isLink: false })) }
  })
  on('process.run', (_, e) => {
    const ok = (stdout: string, exitCode = 0) => ({ value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
    const [program, , verb, noun, name] = e.argv
    if (program === 'lsof') return ok([...w.outside, ...w.servers.map(server => server.port)].map(port => `n*:${port}`).join('\n'))
    if (program === 'ipconfig') return ok('192.168.1.20\n')
    if (program !== 'rex') return ok('', 1)
    if (verb === 'window') {
      const after = (flag: string) => e.argv[e.argv.indexOf(flag) + 1] ?? ''
      w.opened.push({ tab: name ?? '', cwd: after('-c'), focus: e.argv.find(arg => arg.startsWith('--focus')) ?? '' })
      return ok(JSON.stringify({ window_id: 'window:new', block_ids: ['block:new'] }))
    }
    if (verb === 'send') {
      const command = e.argv.at(-1) ?? ''
      w.sent.push(command)
      const port = Number(command.match(/PORT=(\d+)/)?.[1])
      const opened = w.opened.at(-1)
      if (w.outcome === 'ready' && opened) w.servers.push({ ...RUNNING, port, cwd: opened.cwd, tab: opened.tab, pane: 'block:new' })
      return ok('')
    }
    if (verb === 'send-key') return ok('')
    if (verb === 'capture') return ok(w.screen)
    if (verb === 'block' && noun === 'close') {
      w.closed.push(name ?? '')
      return ok('')
    }
    if (verb === 'do') return ok(JSON.stringify(e.argv.some(arg => arg.startsWith('port=')) ? { state: w.outcome } : w.servers))
    return ok('', 1)
  })
  return w
}

async function begin($: Engine) {
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
}

async function tryTool($: Engine, app?: string) {
  const result = await $.tool.call({ tool: TRY, ...(app ? { app } : {}) })
  return 'deny' in result && result.deny !== undefined ? `DENY ${result.deny}` : String(result.result)
}

test('try starts the app in its own named tab, leaves the focus alone and answers both URLs', async ($, on) => {
  const w = world(on)
  await begin($)
  const reply = (await tryTool($)).split('\n')
  expect(w.opened).toEqual([{ tab: 'dev server', cwd: '/repo', focus: '--focus=false' }])
  expect(w.sent[0]).toContain('npm run dev')
  expect(reply).toContain('http://localhost:5173')
  expect(reply).toContain('http://192.168.1.20:5173')
})

test('a port held outside Rex is skipped', async ($, on) => {
  const w = world(on)
  w.outside = [5173, 5174]
  await begin($)
  expect((await tryTool($)).split('\n')).toContain('http://localhost:5175')
})

test('a workspace runs in its own folder, in a tab named after it', async ($, on) => {
  const w = world(on)
  await begin($)
  await tryTool($, 'api')
  expect(w.opened[0]).toMatchObject({ tab: 'api server', cwd: '/repo/apps/api' })
})

test('try answers with the tab the app already runs in and starts nothing', async ($, on) => {
  const w = world(on)
  w.servers = [RUNNING]
  await begin($)
  const reply = await tryTool($)
  expect(w.opened).toEqual([])
  expect(reply.split('\n')).toContain('http://localhost:5173')
  expect(reply).toContain('block:dev')
})

test('a copy that had to take another port is found again on the next try', async ($, on) => {
  const w = world(on)
  w.outside = [5173]
  await begin($)
  await tryTool($)
  const again = await tryTool($)
  expect(w.opened.length).toBe(1)
  expect(again.split('\n')).toContain('http://localhost:5174')
})

test('two tries at once start one copy', async ($, on) => {
  const w = world(on)
  await begin($)
  await Promise.all([tryTool($), tryTool($)])
  expect(w.opened.length).toBe(1)
})

test('a server of another project on the same port does not pass for this app', async ($, on) => {
  const w = world(on)
  w.servers = [{ ...RUNNING, cwd: '/repository' }]
  await begin($)
  await tryTool($)
  expect(w.opened.length).toBe(1)
})

test('the URL the app printed comes before the port it listens on', async ($, on) => {
  const w = world(on)
  w.screen = 'dev server on http://app.local, logs in /repo/tmp/dev\n'
  await begin($)
  expect((await tryTool($)).split('\n')).toContain('http://app.local')
})

test('an app that dies on start reports its last output and leaves no tab behind', async ($, on) => {
  const w = world(on)
  w.outcome = 'exited'
  w.screen = 'Error: missing DATABASE_URL\n'
  await begin($)
  expect(await tryTool($)).toContain('missing DATABASE_URL')
  expect(w.closed).toEqual(['block:new'])
})

test('an app still starting keeps its tab', async ($, on) => {
  const w = world(on)
  w.outcome = 'waiting'
  await begin($)
  expect(await tryTool($)).toContain('not listening')
  expect(w.closed).toEqual([])
})

test('a dev server started through Bash is refused and pointed at try', async ($, on) => {
  const w = world(on)
  await begin($)
  const denied = await $.tool.call({ tool: 'Bash', command: 'npm run dev', description: 'dev' })
  expect(String(denied.deny)).toContain(TRY)
  await $.tool.call({ tool: 'Bash', command: 'npm test', description: 'tests' })
  expect(w.bash).toEqual(['npm test'])
})

test('outside Rex, Bash still starts dev servers', async ($, on) => {
  const w = world(on, {})
  await begin($)
  await $.tool.call({ tool: 'Bash', command: 'npm run dev', description: 'dev' })
  expect(w.bash).toEqual(['npm run dev'])
  expect(await tryTool($)).toContain('Bash')
})
