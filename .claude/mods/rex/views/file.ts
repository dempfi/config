import { closeSync, openSync, readSync } from 'node:fs'

export function readFrom(path: string, start: number, end: number) {
  const bytes = Buffer.alloc(end - start)
  const file = openSync(path, 'r')
  try {
    return bytes.subarray(0, readSync(file, bytes, 0, bytes.length, start))
  } finally {
    closeSync(file)
  }
}

export function isAlive(pid: number) {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
