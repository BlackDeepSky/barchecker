#!/bin/bash
# Обновление клиентского экземпляра BarChecker.
# Запускать от blackdeepsky (у него есть sudo):
#   bash /var/www/barchecker-app/deploy/barchecker.sh
#
# Скрипт тянет код продукта, ставит python-зависимости, собирает фронтенд
# и перезапускает только barchecker. Текущий бар и логистика не затрагиваются.
set -euo pipefail

# Пользовательский umask 007 делал бы выкачанные файлы недоступными для
# blackdeepsky, который запускает этот скрипт. 022 — стандартный режим /var/www.
umask 022

TARGET=/var/www/barchecker-app
FRONTEND="$TARGET/frontend"
OWNER=barchecker

echo "[barchecker] git pull"
sudo -H -u "$OWNER" git -C "$TARGET" pull --ff-only origin main

echo "[barchecker] python deps"
sudo -H -u "$OWNER" "$TARGET/backend/.venv/bin/pip" install -q -r "$TARGET/backend/requirements.txt"

echo "[barchecker] frontend"
sudo -H -u "$OWNER" bash -c "cd '$FRONTEND' && npm ci --no-audit --no-fund"
sudo -H -u "$OWNER" bash -c "cd '$FRONTEND' && npm run build"

echo "[barchecker] restart"
sudo systemctl restart barchecker
echo "[barchecker] done"
