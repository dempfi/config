import { expect, test } from 'claude-code/testing'
import { choosePort, devTool, explicitPort, parseListen, printedUrl, runningCopy, runsIn, startsServer } from './servers.ts'

test('a command that starts a dev server is caught wherever it stands in the line', async () => {
  for (const command of [
    'npm run dev',
    'npm start',
    'pnpm dev',
    'cd apps/app && npm run dev -- --port 5180',
    'npm -w apps/app run dev',
    'PORT=4000 npm run dev > /tmp/dev.log 2>&1 &',
    'nohup npm run dev &',
    'env PORT=4000 npx vite',
    'npx vite --port 5173',
    'npx --yes wrangler dev',
    'npx next dev',
    'python3 -m http.server 8000',
    'uv run uvicorn main:app --reload',
    'sleep 1; vite preview',
  ])
    expect([command, startsServer(command)]).toEqual([command, true])
})

test('a command that only mentions a dev server is left alone', async () => {
  for (const command of [
    'npm test',
    'npm run build',
    'npx vite build',
    'npx vite --version',
    'vitest run',
    'cat vite.config.ts',
    'rg "npm run dev" docs',
    "git commit -m 'npm run dev; vite'",
    "cat > notes.md <<'EOF'\nnpm run dev\nEOF",
    'npm run dev:check',
    'curl http://localhost:5173',
    "rex window new 'dev server' -- npm run dev",
  ])
    expect([command, startsServer(command)]).toEqual([command, false])
})

test('a git worktree inside a repo is another copy of the project, not part of it', async () => {
  expect(runsIn('/repo', '/repo')).toBe(true)
  expect(runsIn('/repo/apps/web', '/repo')).toBe(true)
  expect(runsIn('/repository', '/repo')).toBe(false)
  expect(runsIn('/repo/.claude/worktrees/billing', '/repo')).toBe(false)
  expect(runsIn('/repo/.claude/worktrees/billing/apps/web', '/repo/.claude/worktrees/billing')).toBe(true)
})

test('the running copy of a stack is the server nearest the port the app asks for', async () => {
  const at = (port: number, tab: string) => ({ port, address: '*', pid: port, name: 'node', cwd: '/repo', tab, label: '', pane: 'block:a' })
  const app = { dir: '/repo', name: 'dev server' }
  expect(runningCopy([at(49526, 'dev server'), at(5174, 'dev server')], app, 5173)?.port).toBe(5174)
  expect(runningCopy([at(5173, 'billing')], app, 5173)?.port).toBe(5173)
  expect(runningCopy([at(9000, 'billing')], app, 5173)).toBeUndefined()
})

test('listeners say which ports are taken and which answer beyond this computer', async () => {
  const listening = parseListen(['p301', 'f21', 'n*:5173', 'f22', 'n127.0.0.1:24678', 'p500', 'n[::1]:8787'].join('\n'))
  expect(listening).toEqual([
    { port: 5173, isLan: true },
    { port: 24678, isLan: false },
    { port: 8787, isLan: false },
  ])
})

test('the tool behind a script decides its default port, and a flag overrides it', async () => {
  expect(devTool('vite dev')?.port).toBe(5173)
  expect(devTool('vite preview')?.port).toBe(4173)
  expect(devTool('wrangler dev --persist-to ../.wrangler')?.port).toBe(8787)
  expect(devTool('tsx tools/dev/dev.ts')).toBeUndefined()
  expect(explicitPort('vite dev --port=5181')).toBe(5181)
  expect(explicitPort('PORT=4000 node server.js')).toBe(4000)
})

test('a free port skips every port something listens on', async () => {
  expect(choosePort(5173, new Set())).toBe(5173)
  expect(choosePort(5173, new Set([5173, 5174]))).toBe(5175)
})

test('the printed URL is one a browser can open', async () => {
  expect(printedUrl('dev server on http://app.local, logs in /repo/tmp')).toBe('http://app.local')
  expect(printedUrl('Serving on http://0.0.0.0:8000/ ...')).toBeUndefined()
})
