import type { PlacedPane } from './panes.ts'

const TERMINAL = 'com.superlogical.terminal'

export type View = {
  session_id: string
  label: string
  active_window_id: string
  windows: {
    window_id: string
    focused_block_id: string
    layers: { blocks: { block_id: string; creator_name: string }[] }[]
  }[]
}

export type Client = { info?: { kind: string }; session_ids?: string[] }

export const PLACES = ['tab', 'session', 'right', 'left', 'above', 'below'] as const
export type Place = (typeof PLACES)[number]

export type Anchor = { session: string; block: string }

export type OpenRequest = { where: Place; anchor: Anchor; cwd?: string; title?: string; takesFocus: boolean }

export function isPlace(value: unknown): value is Place {
  return (PLACES as readonly unknown[]).includes(value)
}

export function appSessions(clients: Client[]) {
  return new Set(clients.filter(client => client.info?.kind === 'app').flatMap(client => client.session_ids ?? []))
}

export function placedPanes(view: View, shown: Set<string>): PlacedPane[] {
  return view.windows.flatMap((window, index) =>
    window.layers
      .flatMap(layer => layer.blocks)
      .filter(block => block.creator_name === TERMINAL)
      .map(block => ({
        id: block.block_id,
        rexSession: view.session_id,
        rexSessionLabel: view.label,
        window: window.window_id,
        tab: index + 1,
        isFront:
          shown.has(view.session_id) &&
          window.window_id === view.active_window_id &&
          block.block_id === window.focused_block_id,
      })),
  )
}

export function screenRows(capture: string, rows: number) {
  return capture.replace(/\n$/, '').split('\n').slice(-rows).join('\n')
}

export function chord(key: string, modifiers: string | undefined) {
  const held = (modifiers ?? '').split(/[,+]/).map(name => name.trim())
  return [...held.filter(Boolean), key].join('+')
}

export function openCommand({ where, anchor, cwd, title, takesFocus }: OpenRequest) {
  const directory = cwd ? ['--cwd', cwd] : []
  const label = title ? [title] : []
  const focus = `--focus=${takesFocus}`
  switch (where) {
    case 'tab':
      return ['window', 'new', '-s', anchor.session, ...label, ...directory, focus, '--json']
    case 'session':
      return ['new', ...label, ...directory, '--json']
    case 'right':
    case 'left':
    case 'above':
    case 'below':
      return [
        'split',
        '-s',
        anchor.session,
        '-b',
        anchor.block,
        `--split=${where}`,
        ...(title ? ['--label', title] : []),
        ...directory,
        focus,
        '--json',
      ]
  }
}
