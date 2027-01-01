import type { PlacedPane } from './panes.ts'

const TERMINAL = 'com.superlogical.terminal'

export type View = {
  session_id: string
  label: string
  active_window_id: string
  windows: Window[]
}

export type Window = {
  window_id: string
  label: string
  focused_block_id: string
  layers: Layer[]
}

export type Block = { block_id: string; label: string; creator_name: string; owner?: string }

export type Layer = { blocks: Block[] }

export type Client = { client_id: string; info?: { kind: string }; principal: { transport: string }; session_ids?: string[] }

export const WAIT_UNTIL_RESTED = `
local deadline = os.time() + rex.args.seconds
local function report()
  local reply = rex.call("block.method", { session_id = rex.session_id, block_id = rex.block_id, method = "program_status" })
  for _, record in ipairs(reply and reply.records or {}) do
    if not record.id then return record end
  end
  return { state = "ended" }
end
local function concerns(ev, ctx)
  return ctx.block_id == rex.block_id and ev.record ~= nil and not ev.record.id
end
while true do
  local now = report()
  local left = deadline - os.time()
  if now.state ~= "working" or left <= 0 then return now end
  rex.wait("terminal.program_status_changed", concerns, math.min(left, 15))
end
`

export function windowOf(view: View, block: string) {
  return view.windows.find(window => window.layers.some(layer => layer.blocks.some(one => one.block_id === block)))
}

export function isUnnamed(window: Window) {
  return window.label === `Window ${window.window_id.slice(-8)}`
}

export function blocksOf(window: Window) {
  return window.layers.flatMap(layer => layer.blocks)
}

export function isUnnamedBlock(block: Block) {
  return block.label === 'shell'
}

export function isShownRemotely(view: View, block: string, clients: Client[]) {
  const owner = view.windows
    .flatMap(window => window.layers.flatMap(layer => layer.blocks))
    .find(one => one.block_id === block)?.owner
  return clients.some(client => client.client_id === owner && client.principal.transport !== 'unix')
}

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
