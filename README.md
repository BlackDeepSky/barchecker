# BarChecker

White-label продукт для бара: меню как в бумажной карте, продукты и состав с
себестоимостью, приходы (ТТН), склад и переучёт с расхождениями,
полуфабрикаты, магазин, распознавание ТТН и чеков, заявка поставщику, финансы,
публичное меню RU/EN, печать A5 и QR.

Первый клиент — `client.blackdeepsky.by`. Текущий `bar.blackdeepsky.by` живёт
в отдельном репозитории `logist_helper` и этим проектом не затрагивается.

## Стек

- backend: FastAPI + PostgreSQL (psycopg2), отдельная БД `barchecker`;
- frontend: React + Vite + TypeScript, дизайн-система бара (форк);
- сервис: systemd, `127.0.0.1:8100`, наружу — только через Cloudflare Tunnel.

## Структура

```
backend/src/
  main.py            FastAPI: /api/auth, /api/bc, статика SPA
  auth.py            вход, токены, блокировка перебора
  ocr.py             сканы ТТН/чеков: PDF/фото → JSON
  db.py              пул + схема только bc_* (без логистики)
  routes/barchecker.py
  routes/auth.py
frontend/src/
  App.tsx            /menu, /menu/qr, кабинет
  components/        Modal, BarAuthGate
  barchecker/        меню, продукты, приходы, склад, полуфабрикаты,
                     магазин, финансы, цены, настройки
  styles.css         дизайн-система бара (форк)
deploy/
  barchecker.sh      git pull + сборка + рестарт
  barchecker.service
  barchecker_set_password.py
docs/barchecker.md   эксплуатация
```

## Локальная проверка

```bash
cd frontend && npm ci && npm run build
cd ../backend && python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
.venv/bin/python -m unittest discover -s tests
```

Для запуска API нужен PostgreSQL и `DATABASE_URL`; фронтенд в dev-режиме
проксирует `/api` на `127.0.0.1:8100`.

## Деплой

```bash
ssh blackdeepsky
bash /var/www/barchecker-app/deploy/barchecker.sh
```

Подробности — в `docs/barchecker.md`.
