import hashlib
import html
import json
import os
import re
import struct
import threading
import time
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, quote, unquote, urlparse

OUTPUT = os.path.expanduser('~/ComfyUI-Shared/output')
TIMINGS = os.path.expanduser('~/ComfyUI-Shared/timings.json')
PORT = 8190
COMFY = 'http://127.0.0.1:8188'
PER_PAGE = 60
IMAGES = {'.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp'}

known = {}


def saved_timings():
    try:
        with open(TIMINGS) as f:
            return json.load(f)
    except (OSError, ValueError):
        return {}


timings = saved_timings()


def durations(job):
    stamps = {kind: data['timestamp'] for kind, data in job.get('status', {}).get('messages', []) if 'timestamp' in data}
    if 'execution_start' not in stamps or 'execution_success' not in stamps:
        return []
    seconds = round((stamps['execution_success'] - stamps['execution_start']) / 1000, 1)
    return [
        (image['filename'], seconds)
        for output in job.get('outputs', {}).values()
        for image in output.get('images', [])
        if image.get('type') == 'output'
    ]


def record_timings():
    while True:
        try:
            history = json.load(urllib.request.urlopen(COMFY + '/history?max_items=200', timeout=5))
        except OSError:
            history = {}
        found = dict(pair for job in history.values() for pair in durations(job))
        if found.keys() - timings.keys():
            timings.update(found)
            with open(TIMINGS + '.tmp', 'w') as f:
                json.dump(timings, f)
            os.replace(TIMINGS + '.tmp', TIMINGS)
        time.sleep(10)


def embedded_prompt(path):
    with open(path, 'rb') as f:
        f.seek(8)
        while len(header := f.read(8)) == 8:
            size, kind = struct.unpack('>I4s', header)
            if kind == b'IEND':
                return b''
            if kind != b'tEXt':
                f.seek(size + 4, 1)
                continue
            key, _, value = f.read(size).partition(b'\0')
            if key == b'prompt':
                return value
            f.seek(4, 1)
    return b''


def entry(name):
    stat = os.stat(os.path.join(OUTPUT, name))
    cached = known.get(name)
    if cached and cached['mtime'] == stat.st_mtime:
        return cached
    prompt = embedded_prompt(os.path.join(OUTPUT, name)) if name.lower().endswith('.png') else b''
    known[name] = {
        'name': name,
        'mtime': stat.st_mtime,
        'size': stat.st_size,
        'job': hashlib.sha1(prompt).hexdigest() if prompt else name,
        'prompt': prompt,
    }
    return known[name]


def renders():
    jobs = {}
    for name in os.listdir(OUTPUT):
        if os.path.splitext(name)[1].lower() in IMAGES:
            item = entry(name)
            jobs.setdefault(item['job'], []).append(item)
    return sorted(jobs.values(), key=lambda files: max(f['mtime'] for f in files), reverse=True)


def texts(prompt):
    try:
        graph = json.loads(prompt)
    except ValueError:
        return []
    return [
        node['inputs']['text']
        for node in graph.values()
        if 'TextEncode' in node.get('class_type', '') and isinstance(node.get('inputs', {}).get('text'), str)
    ]


def newest(jobs):
    if not jobs:
        return ''
    lead = max(jobs[0], key=lambda f: f['size'])['name']
    return f'{lead}:{timings.get(lead, "")}'


def status():
    latest = newest(renders())
    try:
        queue = json.load(urllib.request.urlopen(COMFY + '/queue', timeout=1))
    except OSError:
        return {'state': 'stopped', 'waiting': 0, 'latest': latest}
    running, waiting = len(queue['queue_running']), len(queue['queue_pending'])
    return {'state': 'rendering' if running else 'idle', 'waiting': waiting, 'latest': latest}


def label(name):
    return re.sub(r'_?\d+_?\.\w+$', '', name)


def card(files):
    lead = max(files, key=lambda f: f['size'])
    passes = sorted((f for f in files if f is not lead), key=lambda f: f['name'])
    url = lambda f: '/file/' + quote(f['name'])
    caption = lambda f: f'<figcaption>{html.escape(label(f["name"]))}</figcaption>'
    thumb = lambda f, kind: f'<figure class="{kind}"><img loading="lazy" src="{url(f)}">{caption(f)}</figure>'
    full = lambda f, kind: (
        f'<figure class="{kind}"><a href="{url(f)}" target="_blank"><img loading="lazy" src="{url(f)}"></a>{caption(f)}</figure>'
    )
    took = f' · {timings[lead["name"]]}s' if lead['name'] in timings else ''
    finished = time.strftime('%b %d %H:%M', time.localtime(lead['mtime'])) + took
    prompts = ''.join(f'<p>{html.escape(text)}</p>' for text in texts(lead['prompt']))
    return (
        f'<section>{thumb(lead, "lead")}<div class="passes">{"".join(thumb(f, "pass") for f in passes)}</div>'
        f'<time>{finished}</time>'
        f'<dialog>{full(lead, "lead")}<aside><div class="passes">{"".join(full(f, "pass") for f in passes)}</div>'
        f'<time>{finished}</time>{prompts}</aside></dialog></section>'
    )


def page(number):
    jobs = renders()
    shown = jobs[number * PER_PAGE:(number + 1) * PER_PAGE]
    older = f'<a class="more" href="/?page={number + 1}">Older renders</a>' if len(jobs) > (number + 1) * PER_PAGE else ''
    return f'''<!doctype html><html><head><meta charset="utf-8"><title>Renders</title>
<meta name="viewport" content="width=device-width, initial-scale=1"><style>
:root {{ color-scheme: dark; font: 13px/1.5 -apple-system, system-ui, sans-serif; background: #111; color: #ddd; }}
body {{ margin: 0; padding: 12px; }}
main {{ display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 12px; }}
section {{ display: flex; flex-direction: column; gap: 4px; padding: 6px; border-radius: 8px; background: #181818; cursor: pointer; }}
section:hover {{ background: #202020; }}
.passes {{ display: flex; gap: 4px; }}
.passes figure {{ flex: 1; min-width: 0; }}
figure {{ margin: 0; }}
img {{ display: block; width: 100%; border-radius: 4px; background: #222; }}
section > .lead img {{ aspect-ratio: 3 / 4; object-fit: cover; }}
section > .passes img {{ aspect-ratio: 1; object-fit: cover; }}
.lead figcaption {{ display: none; }}
figcaption {{ overflow: hidden; color: #777; font-size: 10px; white-space: nowrap; text-overflow: ellipsis; }}
time {{ color: #777; font-size: 11px; }}
dialog {{ width: 94vw; max-width: 1800px; max-height: 94vh; padding: 16px; border: 0; border-radius: 10px; background: #161616; color: #ddd; cursor: default; }}
dialog[open] {{ display: grid; grid-template-columns: auto minmax(320px, 1fr); gap: 20px; }}
dialog::backdrop {{ background: rgb(0 0 0 / 0.8); }}
dialog .lead img {{ width: auto; max-width: 60vw; max-height: calc(94vh - 32px); object-fit: contain; }}
dialog aside {{ overflow: auto; max-height: calc(94vh - 32px); }}
dialog .passes {{ display: grid; grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)); gap: 8px; margin-bottom: 12px; }}
dialog figcaption {{ font-size: 11px; }}
dialog a:focus:not(:focus-visible) {{ outline: none; }}
dialog p {{ margin: 8px 0 0; color: #bbb; font-size: 13px; line-height: 1.6; user-select: text; }}
.more {{ display: block; padding: 24px; text-align: center; color: #ddd; }}
.badge {{ position: fixed; z-index: 1; top: 16px; right: 16px; display: flex; gap: 8px; align-items: center; padding: 6px 12px; border-radius: 999px; background: rgb(24 24 24 / 0.92); color: #bbb; font-size: 12px; box-shadow: 0 2px 12px rgb(0 0 0 / 0.5); }}
.badge::before {{ width: 8px; height: 8px; border-radius: 50%; background: #666; content: ''; }}
.badge.rendering::before {{ background: #f5a524; animation: pulse 1s ease-in-out infinite alternate; }}
.badge.idle::before {{ background: #3ecf6e; }}
.badge.stopped::before {{ background: #e5484d; }}
@keyframes pulse {{ to {{ opacity: 0.3; }} }}
html::before {{ position: fixed; z-index: 2; inset: 0 0 auto; height: 3px; background: linear-gradient(90deg, transparent, #f5a524, #ffe0a3, #f5a524, transparent) 0 0 / 200% 100%; box-shadow: 0 0 24px 6px rgb(245 165 36 / 0.5); opacity: 0; transition: opacity 0.5s; animation: sweep 1.6s linear infinite; pointer-events: none; content: ''; }}
html.rendering::before {{ opacity: 1; }}
@keyframes sweep {{ from {{ background-position: 200% 0; }} to {{ background-position: 0 0; }} }}
</style></head><body><div class="badge">ComfyUI</div><main data-latest="{html.escape(newest(jobs))}">{"".join(card(files) for files in shown)}</main>{older}
<script>
document.addEventListener('click', event => {{
  if (event.target.tagName === 'DIALOG') return event.target.close()
  const card = event.target.closest('section')
  if (card && !event.target.closest('dialog')) card.querySelector('dialog').showModal()
}})
const badge = document.querySelector('.badge')
const words = {{ rendering: 'Rendering', idle: 'Idle', stopped: 'ComfyUI stopped' }}
const live = !Number(new URLSearchParams(location.search).get('page'))
const reloadGrid = async () => {{
  const fresh = await fetch(location.href).then(answer => answer.text())
  document.querySelector('main').replaceWith(new DOMParser().parseFromString(fresh, 'text/html').querySelector('main'))
}}
const refresh = async () => {{
  const {{ state, waiting, latest }} = await fetch('/status').then(answer => answer.json(), () => ({{ state: 'stopped', waiting: 0 }}))
  badge.className = `badge ${{state}}`
  document.documentElement.classList.toggle('rendering', state === 'rendering')
  badge.textContent = words[state] + (waiting ? ` · ${{waiting}} queued` : '')
  const changed = latest !== undefined && latest !== document.querySelector('main').dataset.latest
  if (live && changed && !document.querySelector('dialog[open]')) await reloadGrid()
}}
refresh()
setInterval(refresh, 2000)
</script></body></html>'''


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        url = urlparse(self.path)
        if url.path == '/status':
            return self.send(200, 'application/json', json.dumps(status()).encode())
        if url.path.startswith('/file/'):
            return self.file(os.path.basename(unquote(url.path[len('/file/'):])))
        number = int(parse_qs(url.query).get('page', ['0'])[0])
        self.send(200, 'text/html; charset=utf-8', page(number).encode())

    def file(self, name):
        path = os.path.join(OUTPUT, name)
        kind = IMAGES.get(os.path.splitext(name)[1].lower())
        if not kind or not os.path.isfile(path):
            return self.send(404, 'text/plain', b'not found')
        with open(path, 'rb') as f:
            self.send(200, kind, f.read(), 'max-age=86400')

    def send(self, status, kind, body, cache='no-store'):
        self.send_response(status)
        self.send_header('Content-Type', kind)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', cache)
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


threading.Thread(target=record_timings, daemon=True).start()
ThreadingHTTPServer(('127.0.0.1', PORT), Handler).serve_forever()
