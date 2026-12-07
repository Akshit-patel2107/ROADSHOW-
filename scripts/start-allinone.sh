#!/usr/bin/env bash
set -euo pipefail

export PORT="${PORT:-7860}"
export NODE_ENV="${NODE_ENV:-production}"
export STORAGE_MODE="${STORAGE_MODE:-local}"
export DATABASE_MODE="${DATABASE_MODE:-sqlite}"
export PROCESSING_MODE="${PROCESSING_MODE:-local}"
export AUTH_MODE="${AUTH_MODE:-local}"
export ROADSHADOW_DATA_DIR="${ROADSHADOW_DATA_DIR:-/data}"
export CV_SERVICE_URL="${CV_SERVICE_URL:-http://127.0.0.1:8000}"
export YOLO_CONFIG_DIR="${YOLO_CONFIG_DIR:-/app/.ultralytics}"
export CV_JOBS_DIR="${CV_JOBS_DIR:-/app/jobs_data}"
export MPLCONFIGDIR="${MPLCONFIGDIR:-/tmp/matplotlib}"

mkdir -p "$ROADSHADOW_DATA_DIR" "$YOLO_CONFIG_DIR" "$CV_JOBS_DIR" "$MPLCONFIGDIR"

cleanup() {
  if [[ -n "${CV_PID:-}" ]]; then
    kill "$CV_PID" 2>/dev/null || true
  fi
  if [[ -n "${WEB_PID:-}" ]]; then
    kill "$WEB_PID" 2>/dev/null || true
  fi
}
trap cleanup SIGTERM SIGINT EXIT

echo "[ROADSHOW] Starting Python CV worker on 127.0.0.1:8000..."
(
  cd /app/cv_worker
  exec /opt/cv_venv/bin/python -m uvicorn main:app --host 127.0.0.1 --port 8000
) &
CV_PID=$!

for i in $(seq 1 45); do
  if ! kill -0 "$CV_PID" 2>/dev/null; then
    echo "[ROADSHOW] Python CV worker exited unexpectedly."
    exit 1
  fi
  if curl -fsS http://127.0.0.1:8000/health >/dev/null 2>&1; then
    echo "[ROADSHOW] Python CV worker is healthy."
    break
  fi
  sleep 1
done

echo "[ROADSHOW] Starting ROADSHOW web + API server on 0.0.0.0:${PORT}..."
cd /app
npm start &
WEB_PID=$!

wait -n "$CV_PID" "$WEB_PID"
exit $?
