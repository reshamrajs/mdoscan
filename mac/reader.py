#!/usr/bin/env python3
"""MDoScan Mac reader: reads cover photos on this Mac, with no online AI.

  photo -> Apple Vision OCR (mac/ocr, built into macOS) -> local Qwen2.5-7B (MLX) -> JSON fields

It also opens a Cloudflare quick tunnel and tells the site (mdoscan.pages.dev) its address,
so scans from any phone reach this Mac. Every request must carry the shared MAC_KEY.
When the Mac is off or asleep the site falls back to Gemini / Workers AI by itself.

Settings (environment variables, or mac/.env):
  MAC_KEY        required; the same value as the site's MAC_KEY secret
  SITE           default https://mdoscan.pages.dev
  MODEL          default ~/Desktop/shiv/local-python-ai/models/qwen2.5-7b-instruct-4bit
  ADAPTER        optional LoRA adapter folder (after fine-tuning)
  PORT           default 8792
  NO_TUNNEL=1    only listen on 127.0.0.1 (local testing)
"""
import base64, hmac, json, os, re, subprocess, sys, tempfile, threading, time, urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HERE = Path(__file__).resolve().parent
for line in (HERE / '.env').read_text().splitlines() if (HERE / '.env').exists() else []:
    if '=' in line and not line.lstrip().startswith('#'):
        k, v = line.split('=', 1); os.environ.setdefault(k.strip(), v.strip())

MAC_KEY = os.environ.get('MAC_KEY', '')
SITE = os.environ.get('SITE', 'https://mdoscan.pages.dev').rstrip('/')
MODEL = os.path.expanduser(os.environ.get('MODEL', '~/Desktop/shiv/local-python-ai/models/qwen2.5-7b-instruct-4bit'))
ADAPTER = os.environ.get('ADAPTER') or None
PORT = int(os.environ.get('PORT', '8792'))
OCR = HERE / 'ocr'
MODEL_TAG = 'mac:' + Path(MODEL).name + ('+lora' if ADAPTER else '')

if len(MAC_KEY) < 24:
    sys.exit('Set MAC_KEY (at least 24 characters) in mac/.env; use the same value for the site secret MAC_KEY.')

def log(*a): print(time.strftime('%H:%M:%S'), *a, flush=True)

# ---------- OCR ----------
def build_ocr():
    src = HERE / 'ocr.swift'
    if not OCR.exists() or OCR.stat().st_mtime < src.stat().st_mtime:
        log('compiling Apple Vision OCR helper ...')
        subprocess.run(['swiftc', '-O', str(src), '-o', str(OCR)], check=True)

def ocr(data_url):
    m = re.match(r'^data:image/(jpeg|png|webp);base64,(.+)$', data_url or '', re.S)
    if not m: raise ValueError('bad image')
    with tempfile.NamedTemporaryFile(suffix='.' + m.group(1).replace('jpeg', 'jpg')) as f:
        f.write(base64.b64decode(m.group(2))); f.flush()
        out = subprocess.run([str(OCR), f.name], capture_output=True, text=True, timeout=60).stdout
    head, _, text = out.partition('\n')
    score = int(head.split()[1]) if head.startswith('#score') else 0
    return score, text.strip()

# ---------- local language model ----------
lock = threading.Lock()
model = tok = None

def load_model():
    global model, tok
    from mlx_lm import load
    t = time.time()
    model, tok = load(MODEL, adapter_path=ADAPTER)
    log(f'model ready: {MODEL_TAG} ({time.time() - t:.1f}s)')

def ask_model(prompt, text):
    from mlx_lm import generate
    prompt = (prompt.replace('reading the COVER PAGE', 'reading the OCR TEXT of the COVER PAGE')
              .replace('The photo may be rotated, tilted or taken at an angle. Read it carefully',
                       'The text was read from a photo by OCR; cells on one table row are joined by " | ". Read it carefully'))
    msgs = [{'role': 'user', 'content': prompt + '\n\nOCR TEXT:\n' + text[:6000]}]
    p = tok.apply_chat_template(msgs, add_generation_prompt=True, tokenize=False)
    with lock:   # one generation at a time keeps memory steady
        out = generate(model, tok, prompt=p, max_tokens=700, verbose=False)
    m = re.search(r'\{[\s\S]*\}', out)
    if not m: raise ValueError('model returned no JSON')
    return json.loads(re.sub(r'//[^\n"]*\n', '\n', m.group(0)))

def read_cover(images, prompt):
    t = time.time()
    reads = [ocr(i) for i in images[:2]]
    score, text = max(reads, key=lambda r: r[0])
    if len(text) < 20: raise ValueError('no text found on the photo')
    fields = ask_model(prompt, text)
    log(f'read {len(images)} photo(s), ocr score {score}, {time.time() - t:.1f}s')
    return {'fields': fields, 'model': MODEL_TAG, 'ocrScore': score}

# ---------- HTTP ----------
class Handler(BaseHTTPRequestHandler):
    def reply(self, code, obj):
        b = json.dumps(obj).encode()
        self.send_response(code); self.send_header('content-type', 'application/json'); self.send_header('content-length', str(len(b)))
        self.end_headers(); self.wfile.write(b)

    def authed(self):
        got = self.headers.get('authorization', '')
        return hmac.compare_digest(got.encode(), ('Bearer ' + MAC_KEY).encode())

    def do_GET(self):
        if self.path == '/health' and self.authed(): return self.reply(200, {'ok': True, 'model': MODEL_TAG, 'ready': model is not None})
        self.reply(404, {'error': 'not found'})

    def do_POST(self):
        if self.path != '/read': return self.reply(404, {'error': 'not found'})
        if not self.authed(): return self.reply(401, {'error': 'bad key'})
        n = int(self.headers.get('content-length') or 0)
        if n > 12_000_000: return self.reply(413, {'error': 'too large'})
        try:
            body = json.loads(self.rfile.read(n))
            imgs = [i for i in body.get('images') or [] if isinstance(i, str)]
            if not imgs or not isinstance(body.get('prompt'), str): return self.reply(400, {'error': 'send images and prompt'})
            if model is None: return self.reply(503, {'error': 'model still loading'})
            self.reply(200, read_cover(imgs, body['prompt']))
        except Exception as e:
            log('error:', e); self.reply(500, {'error': str(e)[:200]})

    def log_message(self, *a): pass

# ---------- tunnel + registration ----------
def register(url):
    req = urllib.request.Request(SITE + '/api/mac/register', data=json.dumps({'url': url, 'model': MODEL_TAG}).encode(),
                                 headers={'content-type': 'application/json', 'authorization': 'Bearer ' + MAC_KEY,
                                          'user-agent': 'mdoscan-mac-reader'}, method='POST')
    with urllib.request.urlopen(req, timeout=20) as r: return r.status

def tunnel():
    url = None
    while True:
        p = subprocess.Popen(['cloudflared', 'tunnel', '--no-autoupdate', '--url', f'http://127.0.0.1:{PORT}'],
                             stderr=subprocess.PIPE, stdout=subprocess.DEVNULL, text=True)
        def watch():
            nonlocal url
            for line in p.stderr:
                m = re.search(r'https://[a-z0-9-]+\.trycloudflare\.com', line)
                if m and m.group(0) != url:
                    url = m.group(0); log('tunnel:', url)
        threading.Thread(target=watch, daemon=True).start()
        while p.poll() is None:   # tell the site where we are now, then every 4 minutes (the site ignores a Mac silent for 10)
            if url:
                try: register(url)
                except Exception as e: log('could not reach the site:', e)
            for _ in range(240):
                if p.poll() is not None: break
                time.sleep(1)
        log('tunnel stopped; restarting in 10 s'); url = None; time.sleep(10)

def unregister():
    try: register('')
    except Exception: pass

if __name__ == '__main__':
    build_ocr()
    srv = ThreadingHTTPServer(('127.0.0.1', PORT), Handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    log(f'listening on http://127.0.0.1:{PORT}')
    load_model()
    if os.environ.get('NO_TUNNEL') != '1':
        threading.Thread(target=tunnel, daemon=True).start()
    try:
        while True: time.sleep(3600)
    except KeyboardInterrupt:
        log('stopping'); unregister() if os.environ.get('NO_TUNNEL') != '1' else None
