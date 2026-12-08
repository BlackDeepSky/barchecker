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

## Как выглядит

Данные на скриншотах — вымышленный бар «Курс» на тестовом стенде, не клиентские.

| Главная | Приходы по ТТН |
|---|---|
| ![Главная](docs/screenshots/home.png) | ![Приходы](docs/screenshots/supplies.png) |

| Меню с себестоимостью | Переучёт |
|---|---|
| ![Меню](docs/screenshots/menu-cost.png) | ![Переучёт](docs/screenshots/recount-history.png) |

| Публичное меню для гостей | Мобильный вид |
|---|---|
| ![Публичное меню](docs/screenshots/public-menu.png) | ![Мобильный вид](docs/screenshots/mobile-home.png) |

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
  render.sh          демо-стенд на Render (+ demo_data.py)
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

## Демо-стенд на Render (бесплатно, без своего сервера)

Для показа продукта хватает бесплатного тарифа Render — приложение спит
15 минут простоя и поднимается за минуту, поэтому ни сервера, ни туннеля не нужно.

1. Бесплатная БД: Neon или Supabase. **Render Postgres не подходит** — на
   бесплатном тарифе база удаляется через 30 дней.
2. Render → New → Blueprint → выбрать этот репозиторий: `render.yaml` поднимет
   сервис `barchecker-demo` (free, Frankfurt).
3. Вписать `DATABASE_URL` из Neon. Остальное `render.yaml` задаёт сам:
   вход `owner` / `demo`, `DEMO_SEED=1`.
4. При первом старте `deploy/render.sh` наполняет пустую базу тестовыми данными
   (`deploy/demo_data.py`), повторные старты ничего не дублируют.

Локальная проверка того же пути:

```bash
DATABASE_URL=postgresql://... PWA_PASSWORD=demo DEMO_SEED=1 bash deploy/render.sh
```
