#!/usr/bin/env node
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, openSync, readFileSync, rmSync, statSync } from 'node:fs'
import { connect, createServer } from 'node:net'
import { userInfo } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HANDSHAKE = 'shared-handshake'
const SOCKETS = `/tmp/shared-lsp-${userInfo().uid}`
const ATTEMPTS = 5
const SCRIPT = fileURLToPath(import.meta.url)
const HERE = dirname(SCRIPT)
const PINNED = join(HERE, 'node_modules/.bin')
const VERSIONED = [SCRIPT, join(HERE, 'package-lock.json')].filter(existsSync)

const framed = message => {
  const body = Buffer.from(JSON.stringify({ jsonrpc: '2.0', ...message }))
  return Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`), body])
}

const reader = handle => {
  let buffer = Buffer.alloc(0)
  return chunk => {
    buffer = Buffer.concat([buffer, chunk])
    for (;;) {
      const head = buffer.indexOf('\r\n\r\n')
      if (head < 0) return
      const end = head + 4 + Number(/content-length: *(\d+)/i.exec(buffer.subarray(0, head).toString())[1])
      if (buffer.length < end) return
      const body = buffer.subarray(head + 4, end)
      buffer = buffer.subarray(end)
      handle(JSON.parse(body.toString()))
    }
  }
}

const reached = path =>
  new Promise((attached, refused) => {
    const socket = connect(path)
    socket.once('connect', () => attached(socket))
    socket.once('error', refused)
  })

const serve = (path, minutes, command, args) => {
  const IDLE_AFTER_MS = Number(minutes) * 60_000
  const clients = new Set()
  const documents = new Map()
  const pending = new Map()
  const asked = new Map()
  const greeters = []
  let registrations = []
  let initialize = null
  let capabilities = null
  let configuration = null
  let server = null
  let idle = null
  let asks = 0

  const onDisk = uri => uri.startsWith('file:') && existsSync(fileURLToPath(uri))

  const stampOf = uri => {
    const { mtimeMs, size } = statSync(fileURLToPath(uri))
    return `${mtimeMs} ${size}`
  }

  const textOf = uri => readFileSync(fileURLToPath(uri), 'utf8')

  const toServer = message => {
    server ??= start()
    if (server.held) server.held.push(framed(message))
    else server.child.stdin.write(framed(message))
  }

  const opened = (uri, text) => {
    const document = documents.get(uri)
    document.stamp = onDisk(uri) ? stampOf(uri) : ''
    return { method: 'textDocument/didOpen', params: { textDocument: { uri, ...document.shown, text } } }
  }

  const synced = uri => {
    const document = documents.get(uri)
    if (!onDisk(uri) || stampOf(uri) === document.stamp) return
    document.stamp = stampOf(uri)
    document.shown.version++
    toServer({
      method: 'textDocument/didChange',
      params: { textDocument: { uri, version: document.shown.version }, contentChanges: [{ text: textOf(uri) }] },
    })
  }

  const greeted = ({ client, id }) => client.socket.write(framed({ id, result: capabilities }))

  const resumed = (started, result) => {
    capabilities = result
    started.child.stdin.write(framed({ method: 'initialized', params: {} }))
    if (configuration) started.child.stdin.write(framed(configuration))
    for (const uri of [...documents.keys()].filter(onDisk)) started.child.stdin.write(framed(opened(uri, textOf(uri))))
    for (const raw of started.held) started.child.stdin.write(raw)
    started.held = null
    greeters.splice(0).forEach(greeted)
  }

  const request = message => {
    if (message.method === 'client/registerCapability') registrations.push(message.params)
    if (!clients.size) return toServer({ id: message.id, result: null })
    const id = `shared ${++asks}`
    asked.set(id, message.id)
    for (const client of clients) client.socket.write(framed({ ...message, id }))
  }

  const answer = message => {
    const origin = pending.get(message.id)
    pending.delete(message.id)
    if (clients.has(origin.client)) origin.client.socket.write(framed({ ...message, id: origin.id }))
  }

  const fromServer = started => message => {
    if (message.id === HANDSHAKE) return resumed(started, message.result)
    if (message.method && 'id' in message) return request(message)
    if (message.method) return clients.forEach(client => client.socket.write(framed(message)))
    answer(message)
  }

  const start = () => {
    const child = spawn(command, args, {
      stdio: ['pipe', 'pipe', 'inherit'],
      env: { ...process.env, PATH: `${PINNED}${delimiter}${process.env.PATH}` },
    })
    const started = { child, held: [] }
    registrations = []
    child.stdout.on('data', reader(fromServer(started)))
    child.stdin.on('error', () => {})
    child.once('error', failed => {
      console.error(`${command} did not start: ${failed.message}. Run ${join(HERE, 'install.sh')}`)
      process.exit(127)
    })
    child.once('exit', code => {
      if (server !== started) return
      console.error(`${command} stopped with code ${code}`)
      process.exit(code ?? 1)
    })
    child.stdin.write(framed({ id: HANDSHAKE, method: 'initialize', params: initialize }))
    return started
  }

  const rest = () => {
    if (pending.size) return void (idle = setTimeout(rest, IDLE_AFTER_MS))
    const resting = server
    server = null
    resting?.child.kill()
    if (!clients.size) process.exit(0)
  }

  const close = (client, uri) => {
    if (!client.open.delete(uri)) return
    const document = documents.get(uri)
    if (--document.readers) return
    documents.delete(uri)
    toServer({ method: 'textDocument/didClose', params: { textDocument: { uri } } })
  }

  const open = (client, { uri, languageId, text }) => {
    if (client.open.has(uri)) return synced(uri)
    client.open.add(uri)
    if (documents.has(uri)) return void (documents.get(uri).readers++, synced(uri))
    documents.set(uri, { readers: 1, stamp: '', shown: { languageId, version: 1 } })
    toServer(opened(uri, text))
  }

  const greet = (client, message) => {
    initialize ??= { ...message.params, processId: process.pid }
    if (capabilities) return greeted({ client, id: message.id })
    greeters.push({ client, id: message.id })
    server ??= start()
  }

  const settle = message => {
    const origin = asked.get(message.id)
    if (!asked.delete(message.id)) return
    toServer({ ...message, id: origin })
  }

  const forward = (client, message) => {
    if (!('id' in message)) return toServer(message)
    const id = `${client.name} ${JSON.stringify(message.id)}`
    pending.set(id, { client, id: message.id })
    for (const uri of documents.keys()) synced(uri)
    toServer({ ...message, id })
  }

  const notified = {
    initialized: client =>
      registrations.forEach(params =>
        client.socket.write(framed({ id: `shared ${++asks}`, method: 'client/registerCapability', params })),
      ),
    exit: client => client.socket.end(),
    'workspace/didChangeConfiguration': (_, message) => toServer((configuration = message)),
    'textDocument/didOpen': (client, message) => open(client, message.params.textDocument),
    'textDocument/didChange': (_, message) => documents.has(message.params.textDocument.uri) && synced(message.params.textDocument.uri),
    'textDocument/didClose': (client, message) => close(client, message.params.textDocument.uri),
    '$/cancelRequest': (client, message) =>
      toServer({ ...message, params: { id: `${client.name} ${JSON.stringify(message.params.id)}` } }),
  }

  const fromClient = client => message => {
    clearTimeout(idle)
    idle = setTimeout(rest, IDLE_AFTER_MS)
    if (!message.method) return settle(message)
    if (message.method === 'initialize') return greet(client, message)
    if (message.method === 'shutdown') return client.socket.write(framed({ id: message.id, result: null }))
    if (message.method in notified) return notified[message.method](client, message)
    forward(client, message)
  }

  const accept = socket => {
    const client = { socket, name: `client${++asks}`, open: new Set() }
    clients.add(client)
    socket.on('data', reader(fromClient(client)))
    socket.on('error', () => socket.destroy())
    socket.once('close', () => {
      for (const uri of [...client.open]) close(client, uri)
      clients.delete(client)
      if (!clients.size && !server) process.exit(0)
    })
  }

  const listen = () => {
    const listener = createServer(accept)
    listener.once('error', () =>
      reached(path).then(
        () => process.exit(0),
        () => (rmSync(path, { force: true }), listen()),
      ),
    )
    listener.listen(path, () => {
      process.once('exit', () => rmSync(path, { force: true }))
      process.stdout.on('error', () => {})
      idle = setTimeout(rest, IDLE_AFTER_MS)
      process.stdout.write('ready\n')
    })
  }

  listen()
}

const served = (path, rest) =>
  new Promise(ready => {
    const daemon = spawn(process.execPath, [SCRIPT, '--serve', path, ...rest], {
      detached: true,
      stdio: ['ignore', 'pipe', openSync(`${path}.log`, 'w')],
      env: { ...process.env, OUTLIVES_SESSION: '1' },
    })
    daemon.stdout.once('data', () => (daemon.stdout.destroy(), daemon.unref(), ready()))
    daemon.once('exit', ready)
  })

const attached = async (path, rest, attempts = ATTEMPTS) =>
  reached(path).catch(async refused => {
    if (!attempts) throw refused
    await served(path, rest)
    return attached(path, rest, attempts - 1)
  })

const stopped = (path, how) => () => {
  console.error(`the shared language server ${how}; its log is ${path}.log`)
  process.exit(1)
}

const attach = async rest => {
  mkdirSync(SOCKETS, { recursive: true, mode: 0o700 })
  const version = VERSIONED.map(file => readFileSync(file, 'utf8'))
  const name = createHash('sha1').update([process.cwd(), ...rest, ...version].join('\n')).digest('hex').slice(0, 16)
  const path = `${SOCKETS}/${name}.sock`
  const socket = await attached(path, rest).catch(stopped(path, 'did not start'))
  process.stdin.pipe(socket)
  socket.pipe(process.stdout)
  socket.once('close', stopped(path, 'stopped'))
  process.stdin.once('end', () => process.exit(0))
}

const [first, ...rest] = process.argv.slice(2)
if (first === '--serve') serve(rest[0], rest[1], rest[2], rest.slice(3))
else await attach([first, ...rest])
