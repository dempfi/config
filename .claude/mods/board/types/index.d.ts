export type Section = 'stream' | 'claude' | 'you' | 'others' | 'state'

export type Status = 'open' | 'active' | 'done'

export type Author = 'claude' | 'user'

export type Item = {
  id: number
  section: Section
  text: string
  status: Status
  by: Author
  key?: string
  detail?: string
  options?: string[]
  draft?: string
  who?: string
  at?: number
  answer?: string
}

export type Board = { nextId: number; items: Item[]; changedAt?: number }

export type BoardAction =
  | 'plan'
  | 'add'
  | 'start'
  | 'done'
  | 'ask'
  | 'wait'
  | 'stream'
  | 'note'
  | 'remove'
  | 'clear_done'
  | 'batch'
  | 'show'

export type BoardRequest = {
  action: BoardAction
  ops?: BoardRequest[]
  file?: string
  key?: string
  draft?: string
  who?: string
  at?: number
  items?: string[]
  text?: string
  detail?: string
  options?: string[]
  id?: number
}

export type ChartKind = 'line' | 'scatter' | 'bar' | 'hbar' | 'sparkline'

export type ChartSeries = {
  name?: string
  values?: number[]
  points?: [number, number][]
}

export type ChartSpec = {
  kind: ChartKind
  title?: string
  series: ChartSeries[]
  labels?: string[]
  unit?: string
  height?: number
}

export type ChartRequest = ChartSpec & { pin?: boolean; unpin?: boolean }

export type ChartPiece = { text: string; color?: string; dim?: true }

export type ChartPicture = { file: string; columns: number; rows: number; legend: ChartPiece[][] }

export type ChartPaint = { spec: ChartSpec; columns: number }

export type Chart = { paint: (input: ChartPaint) => Promise<ChartPicture | null> }

declare module 'claude-code' {
  interface EngineInterface {
    chart: Chart
  }
  interface PluginState {
    board: { board: Shaped<Board>; expanded: number; stateOpen: boolean; charts: Shaped<ChartSpec[]> }
  }
  interface McpToolInputs {
    mcp__board__board: BoardRequest
    mcp__board__chart: ChartRequest
  }
}
