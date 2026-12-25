import type { Anchor } from './rex.ts'

export type Agent = { title: string; model: string; minutes: number; steps: string[] }

export type Line = { text: string; tone: 'title' | 'faint' | 'plain' }

type Block = { type: string; text?: string; name?: string; input?: Record<string, unknown> }

export function helperCommand(own: Anchor, foot: string | undefined, label: string) {
  const place = foot ? ['-b', foot,'--split=below', '--ratio', '50'] : ['-b', own.block, '--split=right', '--ratio', '35']
  return ['split', '-s', own.session, ...place, '--label', label, '--focus=false', '--json']
}

function subject({ command, description, file_path: file, pattern, query }: Record<string, unknown>) {
  const said = [description, command, pattern, query].find(value => typeof value === 'string')
  return typeof file === 'string' ? file.slice(file.lastIndexOf('/') + 1) : String(said ?? '')
}

function blocksOf(line: string): Block[] {
  try {
    const row = JSON.parse(line) as { type?: string; message?: { content?: Block[] } }
    return row.type === 'assistant' && Array.isArray(row.message?.content) ? row.message.content : []
  } catch {
    return []
  }
}

export function stepsOf(transcript: readonly string[]) {
  return transcript
    .flatMap(blocksOf)
    .map(block => (block.type === 'tool_use' ? `${block.name?.replace(/^mcp__.*?__/, '')}  ${subject(block.input ?? {})}` : block.type === 'text' ? (block.text ?? '') : ''))
    .map(step => step.trim().split('\n')[0] ?? '')
    .filter(Boolean)
}

export function drawAgents(agents: readonly Agent[], columns: number, rows: number): Line[] {
  const room = Math.max(1, Math.floor(rows / Math.max(1, agents.length)) - 3)
  return agents
    .flatMap(({ title, model, minutes, steps }): Line[] => [
      { text: title, tone: 'title' },
      { text: `${model} · ${minutes}m`, tone: 'faint' },
      ...steps.slice(-room).map((text): Line => ({ text: `  ${text}`, tone: 'plain' })),
      { text: '', tone: 'plain' },
    ])
    .slice(0, rows)
    .map(({ text, tone }) => ({ tone, text: text.length > columns ? `${text.slice(0, columns - 1)}…` : text }))
}
