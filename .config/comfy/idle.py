import json
import time
import urllib.request

API = 'http://127.0.0.1:8188'
IDLE_SECONDS = 600
POLL_SECONDS = 30


def get(path):
    return json.load(urllib.request.urlopen(API + path, timeout=5))


def free():
    body = json.dumps({'unload_models': True, 'free_memory': True}).encode()
    request = urllib.request.Request(API + '/free', data=body, headers={'content-type': 'application/json'})
    urllib.request.urlopen(request, timeout=5)


last, since, loaded = None, time.monotonic(), False
while True:
    time.sleep(POLL_SECONDS)
    try:
        queue = get('/queue')
        latest = list(get('/history?max_items=1'))
    except OSError:
        continue
    if queue['queue_running'] or queue['queue_pending'] or latest != last:
        last, since, loaded = latest, time.monotonic(), True
    elif loaded and time.monotonic() - since > IDLE_SECONDS:
        free()
        loaded = False
        print('idle: unloaded models', flush=True)
