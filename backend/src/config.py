"""Настройки BarChecker. Только то, что нужно продукту, без логистики."""

import os

DATABASE_URL = os.getenv("DATABASE_URL", "")

# Секрет подписи токенов. Пустой — падаем обратно на пароль (совместимость
# с первым деплоем), чтобы уже выданные токены не протухли при переезде.
AUTH_SECRET = os.getenv("AUTH_SECRET", "")
PWA_PASSWORD = os.getenv("PWA_PASSWORD", "")

ADMIN_LOGIN = os.getenv("ADMIN_LOGIN", "owner").strip().lower()
BAR_LOGIN = os.getenv("BAR_LOGIN", "bar").strip().lower()
BAR_PASSWORD = os.getenv("BAR_PASSWORD", "")

# Первичное название заведения. Дальше источник правды — таблица bc_settings.
BC_VENUE_NAME = os.getenv("BC_VENUE_NAME", "").strip()
BC_VENUE_SHORT = os.getenv("BC_VENUE_SHORT", "").strip() or BC_VENUE_NAME
BC_ACCENT = os.getenv("BC_ACCENT", "#c9a24a").strip() or "#c9a24a"
BC_DEFAULT_LANG = os.getenv("BC_DEFAULT_LANG", "ru").strip().lower()
if BC_DEFAULT_LANG not in ("ru", "en"):
    BC_DEFAULT_LANG = "ru"

# Логотипы и прочие файлы заведения живут вне кода, чтобы деплой их не затирал.
BC_DATA_DIR = os.getenv("BC_DATA_DIR", "/var/www/barchecker-data")

# Собранный фронтенд. Пусто — берём frontend/dist рядом с репозиторием.
FRONTEND_DIST = os.getenv("FRONTEND_DIST", "").strip()

# --- Распознавание сканов (ТТН и чеки) -------------------------------------
# Anthropic-совместимый endpoint Go сейчас отдаёт 403 «Endpoint is unavailable»
# для Claude, а OpenAI-совместимый GLM-5.3-Flash работает и понимает картинки.
TTN_OCR_URL = os.getenv(
    "TTN_OCR_URL", "https://opencode.ai/inference/go/openai/v1/chat/completions")
TTN_OCR_MODEL = os.getenv("TTN_OCR_MODEL", "glm-5.3-flash")
TTN_OCR_API_KEY = os.getenv("TTN_OCR_API_KEY", "").strip()
TTN_OCR_TIMEOUT = int(os.getenv("TTN_OCR_TIMEOUT", "120"))
TTN_OCR_DPI = int(os.getenv("TTN_OCR_DPI", "120"))
TTN_OCR_JPEG_QUALITY = int(os.getenv("TTN_OCR_JPEG_QUALITY", "80"))
