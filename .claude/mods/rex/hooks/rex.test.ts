import { expect, test } from 'claude-code/testing'
import { type View, appSessions, chord, openCommand, placedPanes, screenRows } from './rex.ts'

const TERMINAL = 'com.superlogical.terminal'

const VIEW: View = {
  session_id: 'session:1',
  label: 'lantern',
  active_window_id: 'window:2',
  windows: [
    {
      window_id: 'window:1',
      focused_block_id: 'block:a',
      layers: [{ blocks: [{ block_id: 'block:a', creator_name: TERMINAL }] }],
    },
    {
      window_id: 'window:2',
      focused_block_id: 'block:c',
      layers: [
        {
          blocks: [
            { block_id: 'block:b', creator_name: TERMINAL },
            { block_id: 'block:c', creator_name: TERMINAL },
          ],
        },
        { blocks: [{ block_id: 'block:d', creator_name: 'com.example.viewer' }] },
      ],
    },
  ],
}

test('every terminal of a session is placed in its tab, and other blocks are left out', async () => {
  const placed = placedPanes(VIEW, new Set(['session:1']))
  expect(placed.map(pane => [pane.id, pane.window, pane.tab])).toEqual([
    ['block:a', 'window:1', 1],
    ['block:b', 'window:2', 2],
    ['block:c', 'window:2', 2],
  ])
})

test('the front pane is the focused one of the active tab, in a session the app holds', async () => {
  const front = (sessions: string[]) =>
    placedPanes(VIEW, new Set(sessions))
      .filter(pane => pane.isFront)
      .map(pane => pane.id)
  expect(front(['session:1'])).toEqual(['block:c'])
  expect(front([])).toEqual([])
})

test('only app clients hold sessions in front of the user', async () => {
  const sessions = appSessions([
    { info: { kind: 'app' }, session_ids: ['session:1'] },
    { info: { kind: 'cli' }, session_ids: ['session:2'] },
    {},
  ])
  expect([...sessions]).toEqual(['session:1'])
})

test('the screen is the last rows of a capture', async () => {
  expect(screenRows('old\nolder\none\ntwo\n', 2)).toBe('one\ntwo')
  expect(screenRows('one\n', 5)).toBe('one')
})

test('a key joins its modifiers the way Rex spells a chord', async () => {
  expect(chord('tab', 'shift')).toBe('shift+tab')
  expect(chord('a', 'control, option')).toBe('control+option+a')
  expect(chord('enter', undefined)).toBe('enter')
})

test('a pane opens without taking focus unless it is asked to', async () => {
  const anchor = { session: 'session:1', block: 'block:a' }
  expect(openCommand({ where: 'tab', anchor, takesFocus: false })).toContain('--focus=false')
  expect(openCommand({ where: 'below', anchor, takesFocus: false })).toContain('--focus=false')
  expect(openCommand({ where: 'tab', anchor, takesFocus: true })).toContain('--focus=true')
})

test('a split names the pane it divides, and a tab the session it joins', async () => {
  const anchor = { session: 'session:1', block: 'block:a' }
  const split = openCommand({ where: 'below', anchor, takesFocus: false }).join(' ')
  expect(split).toContain('-s session:1 -b block:a --split=below')
  expect(openCommand({ where: 'tab', anchor, takesFocus: false }).join(' ')).toContain('-s session:1')
})
