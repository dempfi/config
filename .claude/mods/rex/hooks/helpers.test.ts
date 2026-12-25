import { expect, test } from 'claude-code/testing'
import { drawAgents, helperCommand, stepsOf } from './helpers.ts'

const row = (block: Record<string, unknown>) => JSON.stringify({ type: 'assistant', message: { content: [block] } })

test('the first helper takes a column at the right and the next ones stack below it', async () => {
  const at = { session: 'block:me', block: 'block:me' }
  expect(helperCommand(at, undefined, 'tests')).toEqual(
    ['split', '-s', 'block:me', '-b', 'block:me', '--split=right', '--ratio', '35', '--label', 'tests', '--focus=false', '--json'],
  )
  expect(helperCommand(at, 'block:last', 'build').join(' ')).toContain('-b block:last --split=below --ratio 50')
})

test('the steps of a subagent are its latest tool calls and words, whatever else its transcript holds', async () => {
  const lines = [
    '{"cut off at the start',
    row({ type: 'tool_use', name: 'Bash', input: { command: 'npm test', description: 'Run the tests' } }),
    JSON.stringify({ type: 'api-request', params: {} }),
    row({ type: 'thinking', thinking: 'hm' }),
    row({ type: 'tool_use', name: 'Read', input: { file_path: '/x/lamp/bulb.ts' } }),
    row({ type: 'tool_use', name: 'mcp__lamp__find_bulb', input: { query: 'porch' } }),
    row({ type: 'text', text: 'Found it.\nThe bulb is off.' }),
  ]
  expect(stepsOf(lines)).toEqual(['Bash  Run the tests', 'Read  bulb.ts', 'find_bulb  porch', 'Found it.'])
})

test('every running subagent is on screen, and none of its lines is wider than the pane', async () => {
  const agent = (title: string) => ({ title, model: 'sonnet', minutes: 4, steps: Array.from({ length: 30 }, (_, at) => `Bash  step ${at} ${'x'.repeat(80)}`) })
  const lines = drawAgents([agent('Check the lamps'), agent('Count the bulbs')], 40, 20)
  expect(lines.length <= 20).toBe(true)
  expect(lines.every(line => line.text.length <= 40)).toBe(true)
  const shown = lines.map(line => line.text).join('\n')
  expect(shown).toContain('Check the lamps')
  expect(shown).toContain('Count the bulbs')
  expect(shown).toContain('step 29')
})
