type Rect = [x: number, y: number, width: number, height: number]
type Leaf = { rect: Rect; block_id: string }
export type Layout = Leaf | { rect: Rect; split: { before: Layout; after: Layout } }

export type View = { windows: { layers: { layout: Layout; blocks: { block_id: string }[] }[] }[] }

const ROUNDING = 0.001

function leaves(layout: Layout): Leaf[] {
  return 'split' in layout ? [layout.split.before, layout.split.after].flatMap(leaves) : [layout]
}

function columnFoot(view: View, own: string) {
  const panes = view.windows
    .flatMap(window => window.layers)
    .filter(layer => layer.blocks.some(block => block.block_id === own))
    .flatMap(layer => leaves(layer.layout))
  return panes
    .filter(({ rect: [x] }) => panes.some(({ block_id, rect: [left, , width] }) => block_id === own && x >= left + width - ROUNDING))
    .sort((a, b) => b.rect[1] - a.rect[1] || a.rect[0] - b.rect[0])[0]?.block_id
}

export function columnPlace(view: View, own: string) {
  const foot = columnFoot(view, own)
  return foot ? ['-b', foot, '--split=below', '--ratio', '50'] : ['-b', own, '--split=right', '--ratio', '35']
}
