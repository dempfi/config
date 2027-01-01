#!/usr/bin/env node
const { readFileSync } = require('node:fs')
const { homedir } = require('node:os')
const { join } = require('node:path')

const rule = readFileSync(join(homedir(), '.claude/rules/ste100.md'), 'utf8')

process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'SubagentStart', additionalContext: rule } }))
