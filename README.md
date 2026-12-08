# BarChecker

White-label продукт для бара: меню как в бумажной карте, продукты и состав с
себестоимостью, приходы (ТТН), склад и переучёт с расхождениями,
полуфабрикаты, магазин, распознавание ТТН и чеков, заявка поставщику, финансы,
публичное меню RU/EN, печать A5 и QR.

Первый клиент — бар в Беларуси, развёрнут на отдельном домене. Второй
экземпляр (`bar.blackdeepsky.by`) живёт в отдельном репозитории `logist_helper`
и этим проектом не затрагивается.

Код открыт для показа: права на продукт принадлежат автору.

## Как собрано

Проект собран с ИИ-агентами, а не «руками по памяти»:

- правила и проектирование — в `AGENTS.md` / `CLAUDE.md`, работа идёт через
  агента (OpenCode, Claude Code): постановка задачи, правки, разбор ошибок;
- порядок один и тот же: контракт API → схема БД → экран → прогон реального
  сценария. Сгенерированный код ревьюится по частям, а не принимается целиком;
- распознавание ТТН и чеков — внешняя мультимодальная модель (`glm-5.3-flash`)
  через OpenAI-совместимый endpoint, без локальных весов (`backend/src/ocr.py`);
- проверка на настоящих документах: скан разбирается в предпросмотре,
  суммы сверяются с «Итого» в ТТН, и только потом приход применяется.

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
