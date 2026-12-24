import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test, { afterEach } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const SHARED = join(HERE, 'shared.mjs')
const FAKE = ['node', join(HERE, 'fake-server.mjs')]
const PINNED = join(HERE, 'node_modules/.bin/tsc')
const IDLE_MINUTES = '0.005'
const RESTED_AFTER_MS = 1500

const relays = []

afterEach(() => {
  for (const relay of relays.splice(0)) relay.kill()
})

const waited = ms => new Promise(done => setTimeout(done, ms))

const folder = () => realpathSync(mkdtempSync(join(tmpdir(), 'shared-lsp-')))

const alive = pid => {
  try {
    return process.kill(pid, 0)
  } catch {
    return false
  }
}

const session = (cwd, command = FAKE, minutes = IDLE_MINUTES) => {
  const relay = spawn('node', [SHARED, minutes, ...command], { cwd, stdio: 'pipe' })
  relays.push(relay)
  const waiting = new Map()
  const said = []
  let asked = 0
  let buffer = Buffer.alloc(0)
  const send = message => {
    const body = Buffer.from(JSON.stringify({ jsonrpc: '2.0', ...message }))
    relay.stdin.write(`Content-Length: ${body.length}\r\n\r\n`)
    relay.stdin.write(body)
  }
  const ask = (method, params) =>
    new Promise(answered => {
      waiting.set(++asked, answered)
      send({ id: asked, method, params })
    })
  const receive = message => {
    if (message.method && 'id' in message) return send({ id: message.id, result: null })
    waiting.get(message.id)?.(message.result)
  }
  relay.stderr.on('data', chunk => said.push(chunk.toString()))
  relay.stdout.on('data', chunk => {
    buffer = Buffer.concat([buffer, chunk])
    for (;;) {
      const head = buffer.indexOf('\r\n\r\n')
      if (head < 0) return
      const end = head + 4 + Number(/content-length: *(\d+)/i.exec(buffer.subarray(0, head).toString())[1])
      if (buffer.length < end) return
      receive(JSON.parse(buffer.subarray(head + 4, end).toString()))
      buffer = buffer.subarray(end)
    }
  })
  const document = file => ({ uri: pathToFileURL(file).href })
  const gone = new Promise(left => relay.once('exit', left))
  return {
    said,
    gone,
    greet: async () => {
      const greeting = await ask('initialize', { processId: process.pid, rootUri: pathToFileURL(cwd).href, capabilities: {} })
      send({ method: 'initialized', params: {} })
      return greeting
    },
    open: file =>
      send({
        method: 'textDocument/didOpen',
        params: { textDocument: { ...document(file), languageId: 'typescript', version: 1, text: readFileSync(file, 'utf8') } },
      }),
    hover: (file, position = { line: 0, character: 0 }) => ask('textDocument/hover', { textDocument: document(file), position }),
    leave: () => (relay.stdin.end(), gone),
  }
}

const written = (cwd, name, text) => {
  const file = join(cwd, name)
  writeFileSync(file, text)
  return file
}

test('sessions in one folder share one server and each gets its own answers', async () => {
  const cwd = folder()
  const [alpha, beta] = [written(cwd, 'alpha.ts', 'alpha'), written(cwd, 'beta.ts', 'beta')]
  const [first, second] = [session(cwd), session(cwd)]
  await Promise.all([first.greet(), second.greet()])
  first.open(alpha)
  second.open(beta)

  const [one, two] = await Promise.all([first.hover(alpha), second.hover(beta)])

  assert.deepEqual([one.contents, two.contents], ['alpha', 'beta'])
  assert.equal(one.server, two.server)
  await Promise.all([first.leave(), second.leave()])
})

test('an edit on disk reaches every session without being announced', async () => {
  const cwd = folder()
  const file = written(cwd, 'edited.ts', 'before')
  const [first, second] = [session(cwd), session(cwd)]
  await Promise.all([first.greet(), second.greet()])
  first.open(file)
  assert.equal((await first.hover(file)).contents, 'before')

  writeFileSync(file, 'after the edit')
  second.open(file)

  assert.equal((await first.hover(file)).contents, 'after the edit')
  assert.equal((await second.hover(file)).contents, 'after the edit')
  await Promise.all([first.leave(), second.leave()])
})

test('the server rests when idle and comes back with the files that were open', async () => {
  const cwd = folder()
  const file = written(cwd, 'rested.ts', 'kept')
  const only = session(cwd)
  await only.greet()
  only.open(file)
  const before = await only.hover(file)

  await waited(RESTED_AFTER_MS)
  const rested = !alive(before.server)
  const after = await only.hover(file)

  assert.equal(rested, true)
  assert.equal(after.contents, 'kept')
  assert.notEqual(after.server, before.server)
  await only.leave()
})

test('a session that leaves takes nothing from the others, and the last one leaves nothing running', async () => {
  const cwd = folder()
  const file = written(cwd, 'left.ts', 'still here')
  const [first, second] = [session(cwd), session(cwd)]
  await Promise.all([first.greet(), second.greet()])
  second.open(file)

  await first.leave()
  const answer = await second.hover(file)
  await second.leave()
  await waited(RESTED_AFTER_MS)

  assert.equal(answer.contents, 'still here')
  assert.equal(alive(answer.server), false)
})

test('a server that cannot start says where to look', async () => {
  const lost = session(folder(), ['no-such-language-server'])
  lost.greet()

  assert.equal(await lost.gone, 1)
  assert.match(lost.said.join(''), /shared language server stopped; its log is .+\.log/)
})

test('the pinned TypeScript answers through the relay', { skip: !existsSync(PINNED) && 'run install.sh first' }, async () => {
  const cwd = folder()
  const file = written(cwd, 'answer.ts', 'export const answer = 1\n')
  const only = session(cwd, ['tsc', '--lsp', '--stdio'], '1')
  await only.greet()
  only.open(file)

  const hover = await only.hover(file, { line: 0, character: 14 })

  assert.match(hover.contents.value, /answer/)
  await only.leave()
})
