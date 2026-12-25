import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { type Agent, type Line, drawAgents, stepsOf } from '../hooks/helpers.ts'
import { isAlive, readFrom } from './file.ts'

type Meta = { description?: string; agentType: string; model?: string; finished?: boolean }

const [folder = '', owner = ''] = process.argv.slice(2)
const EVERY = 1000
const QUIET_CHECKS = 4
const ABANDONED_MS = 30 * 60_000
const RECENT_BYTES = 200_000
const META = '.meta.json'
const TONES: Record<Line['tone'], string> = { title: '\x1b[1m', faint: '\x1b[2m', plain: '' }

let quiet = 0

function running(): Agent[] {
  if (!existsSync(folder)) return []
  return readdirSync(folder, { recursive: true, encoding: 'utf8' })
    .filter(name => name.endsWith(META))
    .flatMap(name => {
      const transcript = statSync(join(folder, name.replace(META, '.jsonl')), { throwIfNoEntry: false })
      if (!transcript || Date.now() - transcript.mtimeMs > ABANDONED_MS) return []
      const meta = JSON.parse(readFileSync(join(folder, name), 'utf8')) as Meta
      if (meta.finished) return []
      const path = join(folder, name.replace(META, '.jsonl'))
      const recent = readFrom(path, Math.max(0, transcript.size - RECENT_BYTES), transcript.size).toString('utf8')
      return [
        {
          title: meta.description ?? meta.agentType,
          model: meta.model ?? meta.agentType,
          minutes: Math.floor((Date.now() - transcript.birthtimeMs) / 60_000),
          steps: stepsOf(recent.split('\n')),
        },
      ]
    })
    .sort((a, b) => b.minutes - a.minutes)
}

function show() {
  const agents = running()
  quiet = agents.length > 0 ? 0 : quiet + 1
  if (quiet >= QUIET_CHECKS || !isAlive(Number(owner))) process.exit(0)
  const lines = drawAgents(agents, process.stdout.columns, process.stdout.rows - 1)
  process.stdout.write(`\x1b[H${lines.map(({ text, tone }) => `${TONES[tone]}${text}\x1b[0m\x1b[K`).join('\r\n')}\x1b[J`)
}

process.stdout.write('\x1b[?25l\x1b[2J')
show()
setInterval(show, EVERY)
