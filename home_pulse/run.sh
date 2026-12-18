#!/usr/bin/env bash
set -e

echo "[Home Pulse] Starting Home Pulse Experience Add-on..."

# Launch the python application in unbuffered mode
exec python3 -u /app/main.py
