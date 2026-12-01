#!/bin/bash
# Starts the MDoScan Mac reader (Apple OCR + local Qwen 7B) and its Cloudflare tunnel.
# Keeps the Mac awake while it runs (caffeinate). Stop with Ctrl+C.
cd "$(dirname "$0")"
PY="${PY:-$HOME/Desktop/shiv/local-python-ai/.venv-train/bin/python}"
[ -x "$PY" ] || { echo "Python with mlx-lm not found at $PY (set PY=...)"; exit 1; }
[ -f .env ] || { echo "Create mac/.env with MAC_KEY=... first (see README)"; exit 1; }
command -v cloudflared >/dev/null || { echo "Install cloudflared: brew install cloudflared"; exit 1; }
exec caffeinate -i "$PY" -u reader.py
