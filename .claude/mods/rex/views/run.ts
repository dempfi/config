import { statSync } from 'node:fs'
import { StringDecoder } from 'node:string_decoder'
import { endingOf } from '../hooks/helpers.ts'
import { isAlive, readFrom } from './file.ts'

const [output = '', title = '', owner = ''] = process.argv.slice(2)
const EVERY = 500
const LINGER = 3000

const decoder = new StringDecoder('utf8')
let at = 0
let recent = ''

process.stdout.write(`\x1b[1m${title}\x1b[0m\n\n`)

function follow() {
  const size = statSync(output, { throwIfNoEntry: false })?.size
  if (size === undefined || !isAlive(Number(owner))) process.exit(0)
  if (size > at) {
    const text = decoder.write(readFrom(output, at, size))
    process.stdout.write(text.replace(/\r?\n/g, '\r\n'))
    recent = (recent + text).slice(-200)
    at = size
  }
  switch (endingOf(recent)) {
    case 'running':
      return setTimeout(follow, EVERY)
    case 'passed':
    case 'stopped':
      return setTimeout(() => process.exit(0), LINGER)
    case 'failed':
      return holdOpen()
  }
}

function holdOpen() {
  process.stdout.write('\r\n\x1b[31mFailed.\x1b[0m \x1b[2mPress any key to close.\x1b[0m')
  process.stdin.setRawMode(true)
  process.stdin.once('data', () => process.exit(0))
}

follow()
