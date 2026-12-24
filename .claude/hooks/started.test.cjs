const assert = require('node:assert/strict')
const { execFileSync, spawn } = require('node:child_process')
const { mkdtempSync, symlinkSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const test = require('node:test')

const HOOK = join(__dirname, 'started.cjs')
const IDLE = 'setInterval(() => {}, 1000)'
const home = mkdtempSync(join(tmpdir(), 'started-'))
const claude = join(home, 'claude')
symlinkSync(process.execPath, claude)

const FAMILY = `
  const { spawn } = require('node:child_process')
  const idle = ${JSON.stringify(IDLE)}
  const child = (env, script) => spawn(process.execPath, ['-e', script], { detached: true, stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, ...env } })
  const parent = child({ CLAUDE_PID: String(process.pid) }, \`
    const grandchild = require('node:child_process').spawn(process.execPath, ['-e', \${JSON.stringify(idle)}], { stdio: 'ignore', env: { ...process.env, CLAUDE_PID: '' } })
    console.log(grandchild.pid)
    \${idle}\`)
  const shared = child({ CLAUDE_PID: String(process.pid), OUTLIVES_SESSION: '1' }, idle)
  parent.stdout.once('data', grandchild => console.log(JSON.stringify({ parent: parent.pid, grandchild: Number(grandchild), shared: shared.pid })))
  ${IDLE}`

const spawned = []

test.afterEach(() => {
  for (const pid of spawned.splice(0)) {
    try {
      process.kill(pid, 'SIGKILL')
    } catch {}
  }
})

const alive = pid => {
  try {
    return process.kill(pid, 0)
  } catch {
    return false
  }
}

const agent = () =>
  new Promise(ready => {
    const running = spawn(claude, ['-e', FAMILY], { stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, CLAUDE_PID: '' } })
    running.stdout.once('data', line => {
      const family = { agent: running.pid, ...JSON.parse(line) }
      spawned.push(...Object.values(family))
      ready(family)
    })
  })

const hook = (...args) =>
  execFileSync(process.execPath, [HOOK, ...args], { encoding: 'utf8', env: { ...process.env, HOME: home, CLAUDE_PID: '' } })

const left = () =>
  hook('list')
    .split('\n')
    .map(row => Number(row.split(' ')[0]))

test('what a dead agent left running is found, and what was meant to outlive it is not', async () => {
  const family = await agent()
  process.kill(family.agent, 'SIGKILL')
  await new Promise(done => setTimeout(done, 200))

  const found = left()

  assert.deepEqual([found.includes(family.parent), found.includes(family.grandchild)], [true, true])
  assert.equal(found.includes(family.shared), false)
})

test('nothing a living agent started is found', async () => {
  const family = await agent()

  const found = left()

  assert.deepEqual([family.parent, family.grandchild, family.shared].filter(pid => found.includes(pid)), [])
})

test('an agent that ends takes what it started with it, and nothing else', async () => {
  const [ending, staying] = [await agent(), await agent()]

  hook('reap', String(ending.agent))

  assert.deepEqual([alive(ending.parent), alive(ending.grandchild)], [false, false])
  assert.deepEqual([alive(ending.agent), alive(ending.shared), alive(staying.parent), alive(staying.grandchild)], [true, true, true, true])
})
