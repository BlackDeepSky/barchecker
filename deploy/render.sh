#!/usr/bin/env bash
# Запуск демо-стенда на Render: поднимаем API, один раз наполняем пустую БД
# тестовыми данными (DEMO_SEED=1) и держим процесс.
#
# Локально проверяется так:
#   DATABASE_URL=... PWA_PASSWORD=demo DEMO_SEED=1 bash deploy/render.sh
set -euo pipefail

PORT="${PORT:-10000}"
cd "$(dirname "$0")/.."

echo "[render] старт API на 0.0.0.0:$PORT"
python -m uvicorn src.main:app --app-dir backend --host 0.0.0.0 --port "$PORT" &
APP_PID=$!

if [ "${DEMO_SEED:-0}" = "1" ]; then
  for _ in $(seq 1 40); do
    if curl -sf "http://127.0.0.1:$PORT/health" >/dev/null 2>&1; then break; fi
    sleep 1
  done
  echo "[render] наполняю демо-данными (если база пустая)"
  python deploy/demo_data.py seed || echo "[render] демо-данные не добавлены — база уже не пустая"
fi

wait "$APP_PID"
