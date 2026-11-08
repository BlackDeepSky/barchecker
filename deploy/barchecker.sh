#!/bin/bash
# Обновление клиентского экземпляра BarChecker.
# Запускать от blackdeepsky (у него есть sudo):
#   bash /var/www/barchecker-app/deploy/barchecker.sh
#
# Скрипт тянет код продукта, ставит python-зависимости, собирает фронтенд
# и перезапускает только barchecker. Текущий бар и логистика не затрагиваются.
set -euo pipefail

TARGET=/var/www/barchecker-app
FRONTEND="$TARGET/frontend"
OWNER=barchecker

echo "[barchecker] git pull"
sudo -H -u "$OWNER" git -C "$TARGET" pull --ff-only origin main

echo "[barchecker] python deps"
sudo -H -u "$OWNER" "$TARGET/backend/.venv/bin/pip" install -q -r "$TARGET/backend/requirements.txt"

echo "[barchecker] frontend"
(cd "$FRONTEND" && sudo -H -u "$OWNER" npm ci --no-audit --no-fund)
(cd "$FRONTEND" && sudo -H -u "$OWNER" npm run build)

echo "[barchecker] restart"
sudo systemctl restart barchecker
echo "[barchecker] done"
