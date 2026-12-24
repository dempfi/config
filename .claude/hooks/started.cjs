#!/usr/bin/env node
const { execFileSync, spawn } = require('node:child_process')
const { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } = require('node:fs')
const { homedir } = require('node:os')
const { basename, join } = require('node:path')

const LEDGERS = join(homedir(), '.claude/state/started')
const OWNER = 'CLAUDE_PID'
const SHARED = 'OUTLIVES_SESSION'
const SIMULATED = /simctl|xcodebuild|xctrace/
const CONTINUES = ['clear', 'resume']
const GRACE_MS = 3000
const STEP_MS = 100

const printed = (command, args) => {
  try {
    return execFileSync(command, args, { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] })
  } catch {
    return ''
  }
}

const environment = pid => {
  try {
    return readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0').join(' ')
  } catch {
    return ''
  }
}

const rows = flags =>
  printed('ps', [flags, '-o', 'pid=,ppid=,command='])
    .split('\n')
    .map(row => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(row))
    .filter(Boolean)
    .map(([, pid, ppid, command]) => ({ pid: Number(pid), ppid: Number(ppid), command }))

const environments = () =>
  process.platform === 'darwin'
    ? new Map(rows('-axEww').map(found => [found.pid, found.command]))
    : { get: environment }

const listed = () => {
  const given = environments()
  return rows('-axww').map(found => ({ ...found, given: given.get(found.pid) ?? '' }))
}

const marked = (given, name) => new RegExp(`(^| )${name}=(\\S+)`).exec(given)?.[2]

const snapshot = () => {
  const processes = listed().map(found => ({
    ...found,
    owner: Number(marked(found.given, OWNER) ?? 0),
    shared: Boolean(marked(found.given, SHARED)),
  }))
  const at = new Map(processes.map(found => [found.pid, found]))
  const agent = pid => basename((at.get(pid)?.command ?? '').split(' ')[0]) === 'claude'
  const ancestors = pid => (at.has(pid) && pid > 1 ? [pid, ...ancestors(at.get(pid).ppid)] : [])
  return { processes, at, agent, ancestors }
}

const started = ({ processes, ancestors }, owned) => {
  const above = new Set(ancestors(process.pid))
  const spared = found => found.shared || above.has(found.pid)
  const reached = new Set(processes.filter(found => owned(found.owner) && !spared(found)).map(found => found.pid))
  for (let grew = true; grew; ) {
    grew = false
    for (const found of processes) {
      if (reached.has(found.pid) || !reached.has(found.ppid) || spared(found)) continue
      reached.add(found.pid)
      grew = true
    }
  }
  return [...reached]
}

const signalled = (pid, signal) => {
  try {
    return process.kill(pid, signal)
  } catch {
    return false
  }
}

const stopped = async pids => {
  for (const pid of pids) signalled(pid, 'SIGTERM')
  for (let waited = 0; waited < GRACE_MS && pids.some(pid => signalled(pid, 0)); waited += STEP_MS)
    await new Promise(done => setTimeout(done, STEP_MS))
  for (const pid of pids) signalled(pid, 'SIGKILL')
}

const ledgerAt = owner => join(LEDGERS, `${owner}.json`)

const ledger = owner => (existsSync(ledgerAt(owner)) ? JSON.parse(readFileSync(ledgerAt(owner), 'utf8')) : { simulators: [], before: [] })

const kept = (owner, entry) => {
  mkdirSync(LEDGERS, { recursive: true })
  writeFileSync(ledgerAt(owner), JSON.stringify(entry))
}

const owners = () => (existsSync(LEDGERS) ? readdirSync(LEDGERS).map(file => Number(file.replace('.json', ''))) : [])

const booted = () =>
  Object.values(JSON.parse(printed('xcrun', ['simctl', 'list', 'devices', 'booted', '-j']) || '{"devices":{}}').devices)
    .flat()
    .map(device => device.udid)

const released = departed => {
  const held = new Set(owners().filter(owner => !departed.includes(owner)).flatMap(owner => ledger(owner).simulators))
  for (const simulator of new Set(departed.flatMap(owner => ledger(owner).simulators)))
    if (!held.has(simulator)) printed('xcrun', ['simctl', 'shutdown', simulator])
  for (const owner of departed) rmSync(ledgerAt(owner), { force: true })
}

const reap = async departed => {
  const seen = snapshot()
  const gone = owner => (departed ? departed === owner : owner > 0 && !seen.agent(owner))
  await stopped(started(seen, gone))
  released(departed ? [departed] : owners().filter(owner => !seen.agent(owner)))
}

const detached = (...args) =>
  spawn(process.execPath, [__filename, ...args], {
    detached: true,
    stdio: 'ignore',
    env: { ...process.env, [OWNER]: '', [SHARED]: '1' },
  }).unref()

const asked = () => {
  try {
    return JSON.parse(readFileSync(0, 'utf8'))
  } catch {
    return {}
  }
}

const agentAbove = () => {
  const { agent, ancestors } = snapshot()
  return ancestors(process.pid).find(agent) ?? 0
}

const noted = moment => {
  const command = String(asked().tool_input?.command ?? '')
  if (!SIMULATED.test(command)) return
  const owner = agentAbove()
  if (!owner) return
  const entry = ledger(owner)
  const now = booted()
  if (moment === 'before') return kept(owner, { ...entry, before: now })
  const mine = now.filter(simulator => command.includes(simulator) || !entry.before.includes(simulator))
  kept(owner, { simulators: [...new Set([...entry.simulators, ...mine])], before: now })
}

const ended = () => {
  if (CONTINUES.includes(asked().reason)) return
  const owner = agentAbove()
  if (owner) detached('reap', String(owner))
}

const [verb, argument] = process.argv.slice(2)
const verbs = {
  before: () => noted('before'),
  after: () => noted('after'),
  end: ended,
  sweep: () => detached('reap'),
  reap: () => reap(Number(argument ?? 0)),
  list: () => {
    const seen = snapshot()
    for (const pid of started(seen, owner => owner > 0 && !seen.agent(owner)))
      console.log(pid, seen.at.get(pid).command.split(' ').slice(0, 3).join(' ').slice(0, 120))
  },
}

Promise.resolve()
  .then(() => verbs[verb]?.())
  .catch(() => {})
  .then(() => process.exit(0))
