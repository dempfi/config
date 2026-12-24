#!/usr/bin/env node
const texts = new Map()

const send = message => {
  const body = Buffer.from(JSON.stringify({ jsonrpc: '2.0', ...message }))
  process.stdout.write(`Content-Length: ${body.length}\r\n\r\n`)
  process.stdout.write(body)
}

const answers = {
  initialize: () => ({ capabilities: {}, serverInfo: { name: 'fake', version: String(process.pid) } }),
  'textDocument/hover': ({ textDocument }) => ({ contents: texts.get(textDocument.uri) ?? null, server: process.pid }),
}

const notices = {
  initialized: () => send({ id: 'watch', method: 'client/registerCapability', params: { registrations: [] } }),
  'textDocument/didOpen': ({ textDocument }) => texts.set(textDocument.uri, textDocument.text),
  'textDocument/didChange': ({ textDocument, contentChanges }) => texts.set(textDocument.uri, contentChanges[0].text),
  'textDocument/didClose': ({ textDocument }) => texts.delete(textDocument.uri),
}

const handle = message => {
  if (message.method in answers) return send({ id: message.id, result: answers[message.method](message.params) })
  if (message.method in notices) notices[message.method](message.params)
}

let buffer = Buffer.alloc(0)
process.stdin.on('data', chunk => {
  buffer = Buffer.concat([buffer, chunk])
  for (;;) {
    const head = buffer.indexOf('\r\n\r\n')
    if (head < 0) return
    const end = head + 4 + Number(/content-length: *(\d+)/i.exec(buffer.subarray(0, head).toString())[1])
    if (buffer.length < end) return
    handle(JSON.parse(buffer.subarray(head + 4, end).toString()))
    buffer = buffer.subarray(end)
  }
})
