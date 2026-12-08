#!/usr/bin/env python3
"""Тестовые данные BarChecker: заполнить пустой стенд и убрать за собой.

Запуск на сервере от root:
    sudo /var/www/barchecker-app/backend/.venv/bin/python \
        /var/www/barchecker-app/deploy/demo_data.py seed
    ... clear

На Render тот же скрипт вызывается из deploy/render.sh, а параметры берутся
из окружения: BC_BASE_URL, ADMIN_LOGIN, PWA_PASSWORD, DATABASE_URL.

Seeder отказывается работать, если в базе уже есть реальные данные:
рискнуть можно только на пустом клиентском экземпляре.
"""

import argparse
import json
import os
import sys
import urllib.error
import urllib.request
from datetime import date, timedelta

import psycopg2

ENV = os.getenv("BC_ENV_FILE", "/var/www/barchecker/app.env")
# На сервере — 8100, на Render — PORT из окружения.
BASE = os.getenv("BC_BASE_URL") or f"http://127.0.0.1:{os.getenv('PORT', '8100')}"
TAG = "ТЕСТ"


def read_env() -> dict:
    """Настройки: окружение в приоритете, файл app.env — для сервера."""
    out = {key: value for key, value in os.environ.items() if value}
    try:
        lines = open(ENV, encoding="utf-8").read().splitlines()
    except OSError:
        # На Render файла нет, на сервере он может быть недоступен сервисному
        # пользователю — в этом случае живём на окружении.
        lines = []
    for line in lines:
        line = line.strip()
        if line and "=" in line and not line.startswith("#"):
            key, value = line.split("=", 1)
            out.setdefault(key, value)
    return out


def make_api(env: dict):
    def call(path, data=None, method=None):
        body = json.dumps(data).encode() if data is not None else None
        req = urllib.request.Request(
            BASE + path, data=body, method=method,
            headers={"content-type": "application/json",
                     "x-pwa-token": TOKEN})
        return json.load(urllib.request.urlopen(req, timeout=60))

    login = urllib.request.Request(
        BASE + "/api/auth/login",
        data=json.dumps({"login": env["ADMIN_LOGIN"],
                         "password": env["PWA_PASSWORD"]}).encode(),
        headers={"content-type": "application/json"})
    TOKEN = json.load(urllib.request.urlopen(login, timeout=30))["token"]
    return call


def ensure_product(call, cache, name, category, volume, unit, price,
                   group="", supplier=""):
    if name in cache:
        return cache[name]
    for product in call("/api/bc/admin/products")["products"]:
        if product["name"] == name:
            cache[name] = product
            return product
    product = call("/api/bc/admin/products", {
        "name": name, "category": category, "volume": volume, "unit": unit,
        "price": price, "purchase_group": group, "supplier": supplier,
    })
    cache[name] = product
    return product


def ensure_category(call, name, column, major=False):
    for category in call("/api/bc/admin/menu")["categories"]:
        if category["name_ru"] == name:
            return category
    return call("/api/bc/admin/categories", {
        "name_ru": name, "name_en": name, "column_no": column,
        "visible_public": True, "visible_internal": True,
        "major": major, "page_break": False,
    })


def ensure_item(call, category_id, name, output, price, bottle_price, recipe):
    for category in call("/api/bc/admin/menu")["categories"]:
        for item in category["items"]:
            if item["name_ru"] == name:
                return item
    item = call("/api/bc/admin/items", {
        "category_id": category_id, "name_ru": name, "name_en": name,
        "description_ru": "Тестовая позиция", "description_en": "Test item",
        "output": output, "price": price, "bottle_price": bottle_price,
        "visible_public": True, "visible_internal": True,
    })
    if recipe:
        call(f"/api/bc/admin/items/{item['id']}/recipe",
             {"lines": recipe}, method="PUT")
    return item


def seed(env):
    call = make_api(env)
    products = {p["name"]: p for p in call("/api/bc/admin/products")["products"]}
    semis = {s["name"]: s for s in call("/api/bc/admin/semis")["semis"]}
    menu = call("/api/bc/admin/menu")["categories"]
    categories = {c["name_ru"]: c for c in menu}
    real = [p["name"] for p in products.values() if not p["name"].startswith(TAG)]
    real += [c["name_ru"] for c in menu if not c["name_ru"].startswith(TAG)]
    if real:
        raise SystemExit(
            "В базе уже есть реальные продукты/категории — тестовые данные "
            "можно сеять только на пустом стенде")

    cache = {}
    gin = ensure_product(call, cache, "ТЕСТ Джин Beefeater", "Джин", 0.7, "л", 45, "Джин")
    tonic = ensure_product(call, cache, "ТЕСТ Тоник Schweppes", "Напитки", 1, "л", 4.5, "Тоник")
    rum = ensure_product(call, cache, "ТЕСТ Ром Havana", "Ром", 0.7, "л", 35, "Ром")
    campari = ensure_product(call, cache, "ТЕСТ Кампари", "Ликер", 1, "л", 30, "Ликер")
    vermouth = ensure_product(call, cache, "ТЕСТ Вермут Martini", "Ликер", 1, "л", 20, "Ликер")
    lime = ensure_product(call, cache, "ТЕСТ Лайм", "Фрукты", 1, "кг", 6, "Фрукты")
    sugar = ensure_product(call, cache, "ТЕСТ Сахар", "Прочее", 1, "кг", 3, "Прочее")
    coffee = ensure_product(call, cache, "ТЕСТ Кофе зерно", "Прочее", 1, "кг", 30, "Прочее")
    napkins = ensure_product(call, cache, "ТЕСТ Салфетки", "Хозтовары", None, "шт", 2, "Хозтовары")
    syrup = semis.get("ТЕСТ Сироп лайма")
    if syrup is None:
        syrup = call("/api/bc/admin/semis", {
            "name": "ТЕСТ Сироп лайма", "volume": 0.5, "unit": "л",
            "lines": [
                {"component_id": lime["id"], "qty": 300},
                {"component_id": sugar["id"], "qty": 300},
            ],
        })

    cocktails = ensure_category(call, "ТЕСТ Коктейли", 1, major=True)
    strong = ensure_category(call, "ТЕСТ Крепкие", 2)
    wine = ensure_category(call, "ТЕСТ Вино", 2)
    snacks = ensure_category(call, "ТЕСТ Закуски", 3)
    ensure_item(call, cocktails["id"], "ТЕСТ Негрони", "100 мл", 22, None, [
        {"product_id": gin["id"], "qty": 50},
        {"product_id": campari["id"], "qty": 30},
        {"product_id": vermouth["id"], "qty": 30},
    ])
    ensure_item(call, cocktails["id"], "ТЕСТ Джин-тоник", "200 мл", 18, None, [
        {"product_id": gin["id"], "qty": 50},
        {"product_id": tonic["id"], "qty": 150},
    ])
    ensure_item(call, cocktails["id"], "ТЕСТ Дайкири", "120 мл", 20, None, [
        {"product_id": rum["id"], "qty": 50},
        {"product_id": lime["id"], "qty": 30},
        {"product_id": syrup["id"], "qty": 20},
    ])
    ensure_item(call, wine["id"], "ТЕСТ Вино Саперави", "150 мл", 12, 60, [])
    ensure_item(call, snacks["id"], "ТЕСТ Орехи Salysol", "60 г", 10, None, [])
    ensure_item(call, strong["id"], "ТЕСТ Ром Havana 50 мл", "50 мл", 10, None, [
        {"product_id": rum["id"], "qty": 50},
    ])

    existing_docs = {d["doc_no"] for d in call("/api/bc/admin/deliveries")["deliveries"]}
    if "TEST-TTN-1" not in existing_docs:
        call("/api/bc/admin/deliveries", {
            "supplier": "ТЕСТ Поставщик 1", "doc_no": "TEST-TTN-1",
            "doc_date": str(date.today() - timedelta(days=2)), "vat_pct": 20,
            "note": "Тестовая ТТН", "lines": [
                {"product_id": gin["id"], "qty": 6, "price_net": 42},
                {"product_id": tonic["id"], "qty": 12, "price_net": 3.5},
                {"product_id": rum["id"], "qty": 4, "price_net": 33},
                {"product_id": campari["id"], "qty": 2, "price_net": 28},
                {"product_id": vermouth["id"], "qty": 2, "price_net": 18},
                {"product_id": coffee["id"], "qty": 2, "price_net": 25},
            ],
        })
    if "TEST-TTN-2" not in existing_docs:
        call("/api/bc/admin/deliveries", {
            "supplier": "ТЕСТ Поставщик 2", "doc_no": "TEST-TTN-2",
            "doc_date": str(date.today() - timedelta(days=1)), "vat_pct": 20,
            "note": "Тестовая ТТН", "lines": [
                {"product_id": lime["id"], "qty": 3, "price_net": 5.5},
                {"product_id": sugar["id"], "qty": 5, "price_net": 2.8},
                {"product_id": napkins["id"], "qty": 10, "price_net": 1.8},
            ],
        })
    if "TEST-TTN-3" not in existing_docs:
        call("/api/bc/admin/deliveries", {
            "supplier": "ТЕСТ Поставщик 3", "doc_no": "TEST-TTN-3",
            "doc_date": str(date.today()), "vat_pct": 20,
            "note": "Тестовая ТТН, другая цена", "lines": [
                {"product_id": tonic["id"], "qty": 2, "price_net": 4.0},
            ],
        })

    shop = call("/api/bc/admin/shop")
    if not any(p["store"].startswith(TAG) for p in shop["purchases"]):
        call("/api/bc/admin/shop", {
            "date": str(date.today()), "store": "ТЕСТ Магазин",
            "note": "Тестовая покупка", "items": [
                {"product_id": tonic["id"], "qty": 6, "unit": "уп.",
                 "price": 4.0, "is_stock": True},
                {"name": "ТЕСТ Салфетки", "qty": 5, "unit": "шт",
                 "price": 2.0, "is_stock": False, "expense_category": "Хозтовары"},
            ],
        })

    test_recounts = [r for r in call("/api/bc/admin/recounts")["recounts"]
                     if r.get("note", "").startswith(TAG)]
    while len(test_recounts) < 2:
        number = len(test_recounts) + 1
        draft = call("/api/bc/admin/recounts", method="POST")
        items = draft.get("items") or []
        stock = {item["id"]: item for item in call("/api/bc/admin/stock")["items"]}
        payload = []
        for item in items:
            current = float(stock.get(item["product_id"], {}).get("stock_base", 0))
            if number == 1:
                actual = current
            else:
                usage = current * 0.5 if item["unit"] != "шт" else min(current, 1)
                actual = max(0, current - usage)
            payload.append({"product_id": item["product_id"],
                            "actual_base": round(actual, 3)})
        call(f"/api/bc/admin/recounts/{draft['id']}/complete", {
            "items": payload,
            "revenue": 500 if number == 2 else None,
            "note": f"{TAG} переучёт {number}",
        }, method="POST")
        test_recounts = [r for r in call("/api/bc/admin/recounts")["recounts"]
                         if r.get("note", "").startswith(TAG)]

    month = date.today().strftime("%Y-%m")
    call("/api/bc/admin/finance/revenue", {
        "month": month, "amount": 1000, "note": f"{TAG} выручка",
    }, method="PUT")
    finance = call(f"/api/bc/admin/finance?month={month}")
    if not any(e["note"].startswith(TAG) for e in finance["expenses"]):
        call("/api/bc/admin/expenses", {
            "date": str(date.today()), "category": "Аренда",
            "amount": 100, "note": f"{TAG} расход",
        })

    print("Тестовые данные добавлены.")
    print(f"Продукты: {len(cache)}, категорий: 4, позиций: 6, "
          f"ТТН: 3, покупка магазина: 1, переучётов: 2.")


def clear(env):
    conn = psycopg2.connect(env["DATABASE_URL"])
    try:
        with conn, conn.cursor() as cur:
            cur.execute("""
                DELETE FROM bc_stock_moves
                WHERE product_id IN (SELECT id FROM bc_products WHERE name LIKE 'ТЕСТ %')
                   OR recount_id IN (SELECT id FROM bc_recounts WHERE note LIKE 'ТЕСТ%')
                   OR shop_id IN (SELECT id FROM bc_shop_purchases WHERE store LIKE 'ТЕСТ %')
            """)
            cur.execute("""
                DELETE FROM bc_recount_items
                WHERE product_id IN (SELECT id FROM bc_products WHERE name LIKE 'ТЕСТ %')
                   OR recount_id IN (SELECT id FROM bc_recounts WHERE note LIKE 'ТЕСТ%')
            """)
            cur.execute("DELETE FROM bc_recounts WHERE note LIKE 'ТЕСТ%'")
            cur.execute("""
                DELETE FROM bc_delivery_lines
                WHERE product_id IN (SELECT id FROM bc_products WHERE name LIKE 'ТЕСТ %')
                   OR delivery_id IN (SELECT id FROM bc_deliveries WHERE supplier LIKE 'ТЕСТ %')
            """)
            cur.execute("DELETE FROM bc_deliveries WHERE supplier LIKE 'ТЕСТ %'")
            cur.execute("""
                DELETE FROM bc_shop_items
                WHERE product_id IN (SELECT id FROM bc_products WHERE name LIKE 'ТЕСТ %')
                   OR purchase_id IN (SELECT id FROM bc_shop_purchases WHERE store LIKE 'ТЕСТ %')
            """)
            cur.execute("DELETE FROM bc_shop_purchases WHERE store LIKE 'ТЕСТ %'")
            cur.execute("""
                DELETE FROM bc_recipe_lines
                WHERE item_id IN (SELECT id FROM bc_items WHERE name_ru LIKE 'ТЕСТ %')
            """)
            cur.execute("DELETE FROM bc_items WHERE name_ru LIKE 'ТЕСТ %'")
            cur.execute("DELETE FROM bc_categories WHERE name_ru LIKE 'ТЕСТ %'")
            cur.execute("""
                DELETE FROM bc_semi_lines
                WHERE semi_id IN (SELECT id FROM bc_products WHERE name LIKE 'ТЕСТ %')
                   OR component_id IN (SELECT id FROM bc_products WHERE name LIKE 'ТЕСТ %')
            """)
            cur.execute("DELETE FROM bc_expenses WHERE note LIKE 'ТЕСТ%'")
            cur.execute("DELETE FROM bc_revenue WHERE note LIKE 'ТЕСТ%'")
            cur.execute("DELETE FROM bc_products WHERE name LIKE 'ТЕСТ %'")
        print("Тестовые данные удалены.")
    finally:
        conn.close()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=("seed", "clear"))
    args = parser.parse_args()
    env = read_env()
    if args.action == "seed":
        seed(env)
    else:
        clear(env)


if __name__ == "__main__":
    main()
