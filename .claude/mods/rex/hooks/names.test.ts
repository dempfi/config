import { expect, test } from 'claude-code/testing'
import { isShort, settled } from './names.ts'

const BILLING = { text: 'Billing', by: 'agent', session: 'Billing' } as const

test('a name the agent chose holds until Claude Code takes it over', () => {
  const chosen = { text: 'Invoices', by: 'agent', session: 'Billing' } as const
  expect(settled(chosen, { session: 'Billing', place: 'Invoices' })).toEqual({ text: 'Invoices', by: 'agent' })
  expect(settled(chosen, { session: 'Invoices', place: 'Invoices' })).toEqual({ text: 'Invoices', by: 'agent' })
})

test('a rename in Claude Code wins and belongs to the user', () => {
  expect(settled(BILLING, { session: 'Taxes', place: 'Billing' })).toEqual({ text: 'Taxes', by: 'user' })
})

test('a rename in Rex wins over the name both had', () => {
  expect(settled(BILLING, { session: 'Billing', place: 'Taxes' })).toEqual({ text: 'Taxes', by: 'agent' })
})

test('a name that drifted before the mod kept names is not taken for the user\'s', () => {
  expect(settled(undefined, { session: 'Billing', place: 'Taxes' })).toEqual({ text: 'Billing', by: 'agent' })
  expect(settled(undefined, { session: 'Billing', place: undefined })).toEqual({ text: 'Billing', by: 'agent' })
})

test('a session resumed in a new tab keeps its name', () => {
  expect(settled(BILLING, { session: 'Billing', place: undefined })).toEqual({ text: 'Billing', by: 'agent' })
})

test('a session with no name anywhere has none to settle', () => {
  expect(settled(undefined, { session: undefined, place: undefined })).toBe(undefined)
})

test('a short name has one or two words', () => {
  expect(['Billing', 'Paper draft', 'Fix the invoices', ''].map(isShort)).toEqual([true, true, false, false])
})
