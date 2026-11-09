"""PostgreSQL для BarChecker: пул соединений и схема только продукта.

Никаких таблиц логистики: если приложение взломают, чужих данных в этой БД
просто нет. Все таблицы продукта начинаются с ``bc_``.
"""

import threading

import psycopg2
import psycopg2.extras
import psycopg2.pool

from .config import (
    ADMIN_LOGIN, BAR_LOGIN, PWA_PASSWORD, BAR_PASSWORD,
    BC_ACCENT, BC_DEFAULT_LANG, BC_VENUE_NAME, BC_VENUE_SHORT, DATABASE_URL,
)
from .passwords import hash_password

# Один пул на процесс. Обработчики синхронные, FastAPI гоняет их в пуле потоков,
# поэтому пул обязан быть потокобезопасным.
_pool = None
_pool_lock = threading.Lock()


def _get_pool():
    global _pool
    if _pool is None:
        with _pool_lock:
            if _pool is None:
                _pool = psycopg2.pool.ThreadedConnectionPool(
                    minconn=1, maxconn=10, dsn=DATABASE_URL, sslmode="require"
                )
    return _pool


def close_pool():
    global _pool
    if _pool is not None:
        _pool.closeall()
        _pool = None


class CursorWrapper:
    def __init__(self, cur):
        self._cur = cur

    def fetchone(self):
        return self._cur.fetchone()

    def fetchall(self):
        return self._cur.fetchall()

    def __iter__(self):
        return iter(self._cur)


class ConnectionWrapper:
    def __init__(self):
        self.conn = _get_pool().getconn()

    def execute(self, sql, params=None):
        cur = self.conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        cur.execute(sql, params or ())
        return CursorWrapper(cur)

    def commit(self):
        self.conn.commit()

    def close(self):
        # Возвращаем соединение без открытой транзакции: иначе оно висит
        # "idle in transaction" и держит снимок/блокировки.
        try:
            self.conn.rollback()
        except Exception:
            pass
        _get_pool().putconn(self.conn)

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc_val, exc_tb):
        self.close()
        return False


def get_db():
    return ConnectionWrapper()


def init_db():
    """Создаёт схему продукта, если её нет. Данные не трогает."""
    with get_db() as conn:
        _ensure_users(conn)
        _ensure_barchecker_tables(conn)
        conn.commit()


def _ensure_users(conn):
    """Учётки порталов: админ (logist.*) и бармен (bar.*).

    Пароли хранятся только scrypt-хешем. Первичные учётки создаются из env
    (ADMIN_LOGIN/PWA_PASSWORD, BAR_LOGIN/BAR_PASSWORD) один раз: ON CONFLICT DO NOTHING,
    поэтому смена пароля в таблице не затирается следующим рестартом.
    """
    conn.execute("""
        CREATE TABLE IF NOT EXISTS users (
            id SERIAL PRIMARY KEY,
            login TEXT NOT NULL UNIQUE,
            password_hash TEXT NOT NULL,
            role TEXT NOT NULL CHECK (role IN ('admin', 'bar')),
            is_active BOOLEAN NOT NULL DEFAULT TRUE,
            created_at TIMESTAMP DEFAULT NOW(),
            last_login_at TIMESTAMP
        )
    """)
    for login, password, role in (
        (ADMIN_LOGIN, PWA_PASSWORD, "admin"),
        (BAR_LOGIN, BAR_PASSWORD, "bar"),
    ):
        if not login or not password:
            continue
        conn.execute(
            "INSERT INTO users (login, password_hash, role) VALUES (%s, %s, %s) "
            "ON CONFLICT (login) DO NOTHING",
            (login, hash_password(password), role),
        )


def _ensure_barchecker_tables(conn):
    """BarChecker: настройки заведения, категории и позиции публичного меню."""
    conn.execute("""
        CREATE TABLE IF NOT EXISTS bc_settings (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            venue_name TEXT NOT NULL DEFAULT '',
            venue_short TEXT NOT NULL DEFAULT '',
            logo_url TEXT NOT NULL DEFAULT '',
            accent TEXT NOT NULL DEFAULT '#c9a24a',
            theme TEXT NOT NULL DEFAULT 'warm',
            currency TEXT NOT NULL DEFAULT 'BYN',
            default_lang TEXT NOT NULL DEFAULT 'ru',
            updated_at TIMESTAMP DEFAULT NOW()
        )
    """)
    conn.execute("""
        CREATE TABLE IF NOT EXISTS bc_categories (
            id SERIAL PRIMARY KEY,
            name_ru TEXT NOT NULL,
            name_en TEXT NOT NULL DEFAULT '',
            sort INTEGER NOT NULL DEFAULT 0,
            column_no INTEGER NOT NULL DEFAULT 1,
            visible_internal BOOLEAN NOT NULL DEFAULT TRUE,
            visible_public BOOLEAN NOT NULL DEFAULT TRUE,
            page_break BOOLEAN NOT NULL DEFAULT FALSE,
            major BOOLEAN NOT NULL DEFAULT FALSE,
            created_at TIMESTAMP DEFAULT NOW()
        )
    """)
    conn.execute("""
        CREATE TABLE IF NOT EXISTS bc_items (
            id SERIAL PRIMARY KEY,
            category_id INTEGER NOT NULL REFERENCES bc_categories(id) ON DELETE CASCADE,
            name_ru TEXT NOT NULL,
            name_en TEXT NOT NULL DEFAULT '',
            description_ru TEXT NOT NULL DEFAULT '',
            description_en TEXT NOT NULL DEFAULT '',
            output TEXT NOT NULL DEFAULT '',
            price NUMERIC(12,2),
            bottle_price NUMERIC(12,2),
            sort INTEGER NOT NULL DEFAULT 0,
            visible_internal BOOLEAN NOT NULL DEFAULT TRUE,
            visible_public BOOLEAN NOT NULL DEFAULT TRUE,
            created_at TIMESTAMP DEFAULT NOW()
        )
    """)
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_bc_items_category ON bc_items(category_id, sort)")
    conn.execute("""
        CREATE TABLE IF NOT EXISTS bc_products (
            id SERIAL PRIMARY KEY,
            name TEXT NOT NULL,
            category TEXT NOT NULL DEFAULT '',
            volume DOUBLE PRECISION,
            unit TEXT NOT NULL DEFAULT 'л'
                CHECK (unit IN ('л', 'кг', 'шт')),
            price NUMERIC(12,2),
            supplier TEXT NOT NULL DEFAULT '',
            purchase_group TEXT NOT NULL DEFAULT '',
            is_semi BOOLEAN NOT NULL DEFAULT FALSE,
            created_at TIMESTAMP DEFAULT NOW()
        )
    """)
    conn.execute(
        "ALTER TABLE bc_products ADD COLUMN IF NOT EXISTS "
        "purchase_group TEXT NOT NULL DEFAULT ''")
    conn.execute(
        "ALTER TABLE bc_products ADD COLUMN IF NOT EXISTS "
        "is_semi BOOLEAN NOT NULL DEFAULT FALSE")
    conn.execute("""
        CREATE TABLE IF NOT EXISTS bc_recipe_lines (
            id SERIAL PRIMARY KEY,
            item_id INTEGER NOT NULL REFERENCES bc_items(id) ON DELETE CASCADE,
            product_id INTEGER NOT NULL REFERENCES bc_products(id) ON DELETE RESTRICT,
            qty DOUBLE PRECISION NOT NULL,
            sort INTEGER NOT NULL DEFAULT 0,
            UNIQUE (item_id, product_id)
        )
    """)
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_bc_recipe_item ON bc_recipe_lines(item_id, sort)")
    # Полуфабрикат — тот же продукт с is_semi, но цена считается из состава,
    # а не вводится руками. Так меню и склад работают с ним одинаково.
    conn.execute("""
        CREATE TABLE IF NOT EXISTS bc_semi_lines (
            id SERIAL PRIMARY KEY,
            semi_id INTEGER NOT NULL REFERENCES bc_products(id) ON DELETE CASCADE,
            component_id INTEGER NOT NULL REFERENCES bc_products(id) ON DELETE RESTRICT,
            qty DOUBLE PRECISION NOT NULL CHECK (qty > 0),
            sort INTEGER NOT NULL DEFAULT 0,
            UNIQUE (semi_id, component_id)
        )
    """)
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_bc_semi_lines_semi "
        "ON bc_semi_lines(semi_id, sort)")
    # Приходы (ТТН). Журнал — источник цен и количеств: продукт получает цену
    # из последнего прихода, а остаток считается по складским движениям.
    conn.execute("""
        CREATE TABLE IF NOT EXISTS bc_deliveries (
            id SERIAL PRIMARY KEY,
            supplier TEXT NOT NULL DEFAULT '',
            doc_no TEXT NOT NULL DEFAULT '',
            doc_date DATE NOT NULL,
            vat_pct NUMERIC(5,2) NOT NULL DEFAULT 20,
            currency TEXT NOT NULL DEFAULT 'BYN',
            note TEXT NOT NULL DEFAULT '',
            total_net NUMERIC(12,2) NOT NULL DEFAULT 0,
            total_gross NUMERIC(12,2) NOT NULL DEFAULT 0,
            created_at TIMESTAMP DEFAULT NOW()
        )
    """)
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_bc_deliveries_date "
        "ON bc_deliveries(doc_date DESC, id DESC)")
    conn.execute("""
        CREATE TABLE IF NOT EXISTS bc_delivery_lines (
            id SERIAL PRIMARY KEY,
            delivery_id INTEGER NOT NULL REFERENCES bc_deliveries(id) ON DELETE CASCADE,
            product_id INTEGER NOT NULL REFERENCES bc_products(id) ON DELETE RESTRICT,
            name TEXT NOT NULL,
            unit TEXT NOT NULL,
            volume DOUBLE PRECISION,
            qty NUMERIC(12,3) NOT NULL CHECK (qty > 0),
            price_net NUMERIC(12,2) NOT NULL,
            price_gross NUMERIC(12,2) NOT NULL,
            total_net NUMERIC(12,2) NOT NULL,
            total_gross NUMERIC(12,2) NOT NULL,
            sort INTEGER NOT NULL DEFAULT 0
        )
    """)
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_bc_delivery_lines_delivery "
        "ON bc_delivery_lines(delivery_id, sort)")
    # Движения склада: приход положительный, списание/переучёт — со знаком минус.
    # Храним в базовых единицах (мл/г/шт), чтобы объёмы упаковок не путались.
    conn.execute("""
        CREATE TABLE IF NOT EXISTS bc_stock_moves (
            id SERIAL PRIMARY KEY,
            product_id INTEGER NOT NULL REFERENCES bc_products(id) ON DELETE RESTRICT,
            qty_base DOUBLE PRECISION NOT NULL DEFAULT 0,
            kind TEXT NOT NULL DEFAULT 'delivery',
            delivery_id INTEGER REFERENCES bc_deliveries(id) ON DELETE CASCADE,
            note TEXT NOT NULL DEFAULT '',
            created_at TIMESTAMP DEFAULT NOW()
        )
    """)
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_bc_stock_moves_product "
        "ON bc_stock_moves(product_id, created_at)")
    # Переучёт: снимок ожидаемого остатка и фактические замеры. Проведённый
    # переучёт пишет разницу в bc_stock_moves, поэтому остаток всегда один —
    # сумма движений, а не отдельное поле, которое можно забыть обновить.
    conn.execute("""
        CREATE TABLE IF NOT EXISTS bc_recounts (
            id SERIAL PRIMARY KEY,
            status TEXT NOT NULL DEFAULT 'draft'
                CHECK (status IN ('draft', 'completed')),
            note TEXT NOT NULL DEFAULT '',
            revenue NUMERIC(12,2),
            purchases NUMERIC(12,2),
            counted_at TIMESTAMP,
            completed_at TIMESTAMP,
            created_at TIMESTAMP DEFAULT NOW()
        )
    """)
    # Один черновик на заведение: иначе два бармена посчитают параллельно
    # и спишут остаток дважды.
    conn.execute(
        "CREATE UNIQUE INDEX IF NOT EXISTS idx_bc_recounts_one_draft "
        "ON bc_recounts(status) WHERE status = 'draft'")
    conn.execute("""
        CREATE TABLE IF NOT EXISTS bc_recount_items (
            id SERIAL PRIMARY KEY,
            recount_id INTEGER NOT NULL REFERENCES bc_recounts(id) ON DELETE CASCADE,
            product_id INTEGER NOT NULL REFERENCES bc_products(id) ON DELETE RESTRICT,
            name TEXT NOT NULL,
            unit TEXT NOT NULL,
            volume DOUBLE PRECISION,
            price NUMERIC(12,2),
            expected_base DOUBLE PRECISION NOT NULL DEFAULT 0,
            actual_base DOUBLE PRECISION,
            variance_base DOUBLE PRECISION,
            UNIQUE (recount_id, product_id)
        )
    """)
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_bc_recount_items_recount "
        "ON bc_recount_items(recount_id)")
    # Финансы: выручка по месяцам и расходы. Выручка ручная, потому что кассы
    # у продукта нет; если её не ввели — показываем сумму из переучётов.
    conn.execute("""
        CREATE TABLE IF NOT EXISTS bc_revenue (
            id SERIAL PRIMARY KEY,
            month DATE NOT NULL UNIQUE,
            amount NUMERIC(12,2) NOT NULL DEFAULT 0,
            note TEXT NOT NULL DEFAULT '',
            updated_at TIMESTAMP DEFAULT NOW()
        )
    """)
    conn.execute("""
        CREATE TABLE IF NOT EXISTS bc_expenses (
            id SERIAL PRIMARY KEY,
            expense_date DATE NOT NULL,
            category TEXT NOT NULL DEFAULT '',
            amount NUMERIC(12,2) NOT NULL CHECK (amount >= 0),
            note TEXT NOT NULL DEFAULT '',
            created_at TIMESTAMP DEFAULT NOW()
        )
    """)
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_bc_expenses_date "
        "ON bc_expenses(expense_date DESC, id DESC)")
    # Магазин: покупки хозтоваров и продуктов. Складские строки создают
    # движение склада, строки-расходы — только деньги.
    conn.execute("""
        CREATE TABLE IF NOT EXISTS bc_shop_purchases (
            id SERIAL PRIMARY KEY,
            purchase_date DATE NOT NULL,
            store TEXT NOT NULL DEFAULT '',
            note TEXT NOT NULL DEFAULT '',
            total NUMERIC(12,2) NOT NULL DEFAULT 0,
            created_at TIMESTAMP DEFAULT NOW()
        )
    """)
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_bc_shop_purchases_date "
        "ON bc_shop_purchases(purchase_date DESC, id DESC)")
    conn.execute("""
        CREATE TABLE IF NOT EXISTS bc_shop_items (
            id SERIAL PRIMARY KEY,
            purchase_id INTEGER NOT NULL REFERENCES bc_shop_purchases(id) ON DELETE CASCADE,
            product_id INTEGER REFERENCES bc_products(id) ON DELETE RESTRICT,
            name TEXT NOT NULL,
            qty NUMERIC(12,3) NOT NULL CHECK (qty > 0),
            unit TEXT NOT NULL DEFAULT 'шт',
            price NUMERIC(12,2) NOT NULL DEFAULT 0,
            total NUMERIC(12,2) NOT NULL DEFAULT 0,
            is_stock BOOLEAN NOT NULL DEFAULT FALSE,
            expense_category TEXT NOT NULL DEFAULT '',
            sort INTEGER NOT NULL DEFAULT 0
        )
    """)
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_bc_shop_items_purchase "
        "ON bc_shop_items(purchase_id, sort)")
    conn.execute(
        "ALTER TABLE bc_stock_moves ADD COLUMN IF NOT EXISTS shop_id INTEGER "
        "REFERENCES bc_shop_purchases(id) ON DELETE CASCADE")
    conn.execute(
        "ALTER TABLE bc_stock_moves ADD COLUMN IF NOT EXISTS recount_id INTEGER "
        "REFERENCES bc_recounts(id) ON DELETE CASCADE")
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_bc_stock_moves_recount "
        "ON bc_stock_moves(recount_id)")
    conn.execute(
        "INSERT INTO bc_settings (id, venue_name, venue_short, accent, default_lang) "
        "VALUES (1, %s, %s, %s, %s) ON CONFLICT (id) DO NOTHING",
        (BC_VENUE_NAME or "BarChecker", BC_VENUE_SHORT or BC_VENUE_NAME or "BarChecker",
         BC_ACCENT, BC_DEFAULT_LANG),
    )
