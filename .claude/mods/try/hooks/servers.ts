export type Server = { port: number; address: string; pid: number; name: string; cwd: string; tab: string; label: string; pane: string }

export type Outcome = { state: 'ready' | 'exited' | 'waiting' }

export type Listener = { port: number; isLan: boolean }

export type Tool = { name: string; port: number }

export const TAB_SERVERS = `
local servers = {}
for _, session in ipairs(rex.call("session.list").sessions) do
  rex.call("session.attach", { session_id = session.session_id })
  local view = rex.call("session.view", { session_id = session.session_id })
  for _, window in ipairs(view and view.windows or {}) do
    for _, layer in ipairs(window.layers) do
      for _, block in ipairs(layer.blocks) do
        local reply = rex.call("block.method", { session_id = session.session_id, block_id = block.block_id, method = "ports" })
        local processes = {}
        for _, process in ipairs(reply and reply.processes or {}) do processes[process.pid] = process end
        for _, port in ipairs(reply and reply.ports or {}) do
          local process = processes[port.pid]
          if process and process.cwd then
            servers[#servers + 1] = { port = port.port, address = port.address, pid = port.pid, name = process.name, cwd = process.cwd, tab = window.label, label = block.label or "", pane = block.block_id }
          end
        end
      end
    end
  end
end
return servers
`

export const WAIT_FOR_PORT = `
local wanted = tonumber(rex.args.port)
local deadline = os.time() + tonumber(rex.args.seconds)
local shells = { login = true, fish = true, zsh = true, bash = true, sh = true }
local at_prompt = 0
local function ask(method)
  return rex.call("block.method", { session_id = rex.session_id, block_id = rex.block_id, method = method })
end
while true do
  for _, port in ipairs((ask("ports") or {}).ports or {}) do
    if port.port == wanted then return { state = "ready" } end
  end
  local process = ask("process")
  local front = process and process.foreground
  at_prompt = (front and shells[front.name]) and at_prompt + 1 or 0
  if at_prompt >= 5 then return { state = "exited" } end
  if os.time() >= deadline then return { state = "waiting" } end
  rex.wait("terminal.program_status_changed", function() return false end, 1)
end
`

const TOOLS: readonly { name: string; pattern: RegExp; port: number }[] = [
  { name: 'next', pattern: /\bnext\s+dev\b/, port: 3000 },
  { name: 'wrangler', pattern: /\bwrangler\s+dev\b/, port: 8787 },
  { name: 'astro', pattern: /\bastro\s+dev\b/, port: 4321 },
  { name: 'vite-preview', pattern: /\b(?:vite|vp)\s+preview\b/, port: 4173 },
  { name: 'vite', pattern: /\bvite\b|\bvp\s+dev\b/, port: 5173 },
  { name: 'http.server', pattern: /\bhttp\.server\b/, port: 8000 },
  { name: 'uvicorn', pattern: /\buvicorn\b/, port: 8000 },
  { name: 'comfy', pattern: /\bcomfy/i, port: 8188 },
]

const PREFIX = /^(?:[({]\s*|(?:nohup|exec|env)\s+|timeout\s+\S+\s+|[A-Za-z_]\w*=\S*\s+|(?:npx|bunx|npm\s+exec|pnpm\s+exec|uvx|uv\s+run)\s+(?:-\S*\s+)*)+/

const STARTS_SERVER = [
  /^(?:npm|pnpm|yarn|bun)\s+(?:(?:-w|--workspace|--prefix|-C|--filter)[=\s]\S+\s+)*(?:run\s+)?(?:dev|start|serve|preview)(?=\s|$)/,
  /^vite(?=\s|$)(?!\s+(?:build|optimize))/,
  /^(?:vp|astro)\s+(?:dev|preview)(?=\s|$)/,
  /^wrangler\s+dev(?=\s|$)/,
  /^next\s+(?:dev|start)(?=\s|$)/,
  /^python[\d.]*\s+-m\s+http\.server(?=\s|$)/,
  /^uvicorn\s/,
  /^comfy\s+launch(?=\s|$)/,
]

function commands(line: string) {
  return line
    .replace(/<<-?\s*(['"]?)(\w+)\1[\s\S]*?\n\s*\2(?=\n|$)/g, '')
    .replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, "''")
    .split(/&&|\|\||[;|\n]|(?<!>)&(?!>)/)
    .map(command => command.trim().replace(PREFIX, ''))
}

export function startsServer(line: string) {
  return commands(line).some(command => !/\s--(?:help|version)\b/.test(command) && STARTS_SERVER.some(pattern => pattern.test(command)))
}

export function runsIn(path: string, dir: string) {
  return path === dir || (path.startsWith(`${dir}/`) && !path.slice(dir.length).includes('/worktrees/'))
}

export function isWorktree(dir: string) {
  return dir.includes('/worktrees/')
}

export function runningCopy(servers: readonly Server[], app: { dir: string; name: string }, preferred: number) {
  return servers
    .filter(server => runsIn(server.cwd, app.dir) && (server.port === preferred || [server.tab, server.label].includes(app.name)))
    .sort((a, b) => Math.abs(a.port - preferred) - Math.abs(b.port - preferred))[0]
}

export function devTool(text: string): Tool | undefined {
  const found = TOOLS.find(tool => tool.pattern.test(text))
  return found && { name: found.name, port: found.port }
}

export function explicitPort(text: string) {
  const match = text.match(/--port[=\s]+(\d{2,5})\b/) ?? text.match(/\bPORT=(\d{2,5})\b/) ?? text.match(/\bhttp\.server\s+(\d{2,5})\b/)
  return match ? Number(match[1]) : undefined
}

export function joinPath(base: string, path: string) {
  if (path.startsWith('/')) return path
  const parts = base.split('/')
  for (const piece of path.split('/')) {
    if (piece === '' || piece === '.') continue
    if (piece === '..') parts.pop()
    else parts.push(piece)
  }
  return parts.join('/') || '/'
}

export function parseListen(stdout: string): Listener[] {
  return stdout.split('\n').flatMap(line => {
    const at = line.lastIndexOf(':')
    const port = Number(line.slice(at + 1))
    return line.startsWith('n') && at > 0 && port > 0 ? [{ port, isLan: isOpenToLan(line.slice(1, at)) }] : []
  })
}

export function isOpenToLan(address: string) {
  return ['*', '0.0.0.0', '::', '[::]'].includes(address)
}

export function choosePort(first: number, taken: ReadonlySet<number>) {
  let port = first
  while (taken.has(port) && port < first + 200) port++
  return port
}

export function launchArgs(tool: Tool | undefined, port: number, entry: string | undefined) {
  const name = tool?.name
  if (name === 'vite' || name === 'vite-preview') return ['--port', String(port), '--strictPort', '--host', '0.0.0.0']
  if (name === 'next') return ['--port', String(port), '--hostname', '0.0.0.0']
  if (name === 'wrangler') return ['--port', String(port), '--ip', '0.0.0.0']
  if (name === 'astro' || name === 'uvicorn') return ['--port', String(port), '--host', '0.0.0.0']
  if (name === 'http.server') return [String(port), '--bind', '0.0.0.0']
  if (name === 'comfy') return ['--port', String(port), '--listen', '0.0.0.0']
  if (entry === undefined) return []
  const args = entry.includes('--port') ? ['--port', String(port)] : []
  if (entry.includes('--lan')) args.push('--lan')
  return args
}

export function entryFile(scriptText: string) {
  return scriptText.match(/\b(?:tsx|node|bun)\s+(?:watch\s+)?(?:--\S+\s+)*([\w./-]+\.[cm]?[jt]sx?)\b/)?.[1]
}

export function printedUrl(screen: string) {
  return [...screen.matchAll(/https?:\/\/[^\s'"<>]+/g)].map(([url]) => url.replace(/[.,;:)]+$/, '')).find(url => !url.includes('//0.0.0.0'))
}
