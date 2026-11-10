#!/usr/bin/env python3
"""Перенос меню из мастер-файла bar.* в базу BarChecker.

Читает ``catalog.xlsx`` (листы «Продукция», «Меню», «Состав») и пишет
категории, позиции, продукты и состав в ``bc_*``. Скрипт разовый, поэтому
живёт в deploy/, а не в приложении: openpyxl нужен только для миграции.

Запуск на сервере (в venv логистики — там есть openpyxl и psycopg2):

    sudo /var/www/logist-helper/backend/.venv/bin/python \\
        /var/www/barchecker-app/deploy/import_bar_menu.py --replace

Без ``--replace`` скрипт откажется работать, если в базе уже есть меню:
случайный запуск не должен затереть реальные данные.
"""

import argparse
import sys
from collections import OrderedDict
from pathlib import Path

import openpyxl
import psycopg2
import psycopg2.extras

MENU_SHEET = "Меню"
RECIPE_SHEET = "Состав"
PRODUCTS_SHEET = "Продукция"

# Раскладка бумажной карты bar.*: те же имена и тот же порядок, что в
# frontend/src/barchecker/Menu.tsx. Иначе админка и публичное меню разъедутся.
COLUMN_1 = ["Виски", "Ром", "Ликёр", "Джин", "Бренди", "Водка",
            "Аперитив (Martini)", "Пиво", "Игристые вина"]
COLUMN_2 = ["Коктейли"]
COLUMN_3 = ["Шоты", "Настойки", "Сеты", "Безалкогольные напитки",
            "Кофе и чай", "Закуски"]
MAJOR = {"Коктейли", "Шоты"}
SEMI_CATEGORY = "полуфабрикат"


def read_env(path: str) -> dict:
    out = {}
    for line in Path(path).read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if line and "=" in line and not line.startswith("#"):
            key, value = line.split("=", 1)
            out[key.strip()] = value.strip()
    return out


def norm(value) -> str:
    """Заголовок без регистра, ё и запятых — раскладка листов уже менялась."""
    text = str(value or "").lower().replace("ё", "е").replace(",", " ")
    return " ".join(text.split())


def header(ws) -> dict:
    return {norm(ws.cell(1, c).value): c for c in range(1, ws.max_column + 1)}


def cell(row, cols: dict, name: str):
    index = cols.get(name)
    return row[index - 1] if index else None


def text(value) -> str:
    return " ".join(str(value or "").split())


def number(value):
    if value is None or value == "":
        return None
    try:
        return float(str(value).replace(",", "."))
    except (TypeError, ValueError):
        return None


def is_wine(name: str) -> bool:
    return name == "Вино в ассортименте" or name.startswith(("Вино ·", "Вино:", "Вино -"))


def ordered_columns(names: list[str]):
    """Порядок категорий ровно как в карте bar.*: колонка 1, вино, колонка 2, 3."""
    present = set(names)
    col1 = [n for n in COLUMN_1 if n in present]
    wine = [n for n in names if is_wine(n)]
    spark = col1.index("Игристые вина") if "Игристые вина" in col1 else len(col1)
    col1 = col1[:spark] + wine + col1[spark:]
    col2 = [n for n in COLUMN_2 if n in present]
    col3 = [n for n in COLUMN_3 if n in present]
    used = set(col1) | set(col2) | set(col3)
    rest = [n for n in names if n not in used]
    return col1, col2, col3, rest


def read_catalog(path: str):
    wb = openpyxl.load_workbook(path, data_only=True, read_only=True)
    try:
        # --- продукты: код, название, категория, объём, цена, единица, поставщик
        products = OrderedDict()
        ws = wb[PRODUCTS_SHEET]
        cols = header(ws)
        for row in ws.iter_rows(min_row=2, values_only=True):
            code = text(cell(row, cols, "код"))
            name = text(cell(row, cols, "наименование"))
            if not code or not name:
                continue
            category = text(cell(row, cols, "категория"))
            products[code] = {
                "code": code,
                "name": name,
                "category": category,
                "volume": number(cell(row, cols, "объем л")),
                "price": number(cell(row, cols, "цена закупки")),
                "unit": "кг" if norm(cell(row, cols, "единица")) == "кг" else "л",
                "supplier": text(cell(row, cols, "поставщик")),
                "group": text(cell(row, cols, "группа закупки")),
                "is_semi": category.lower().startswith(SEMI_CATEGORY),
            }

        # --- состав: код меню (M-…) или полуфабриката (N-…), продукт, мл
        recipe = {}
        ws = wb[RECIPE_SHEET]
        cols = header(ws)
        for row in ws.iter_rows(min_row=2, values_only=True):
            owner = text(cell(row, cols, "код меню"))
            product = text(cell(row, cols, "код продукта"))
            ml = number(cell(row, cols, "мл"))
            if not owner or not product or not ml or ml <= 0:
                continue
            recipe.setdefault(owner, []).append({"product": product, "ml": ml})

        # --- меню: категория, название, выход, цены, описание
        items = []
        ws = wb[MENU_SHEET]
        cols = header(ws)
        for index, row in enumerate(ws.iter_rows(min_row=2, values_only=True), start=1):
            name = text(cell(row, cols, "позиция"))
            if not name:
                continue
            items.append({
                "code": f"M-{index:03d}",
                "category": text(cell(row, cols, "категория")),
                "name": name,
                "output": text(cell(row, cols, "объем / выход")),
                "price": number(cell(row, cols, "цена byn")),
                "bottle_price": number(cell(row, cols, "цена бутылки byn")),
                "description": text(cell(row, cols, "описание состава")),
            })
        return products, recipe, items
    finally:
        wb.close()


def product_price_ml(products: dict, recipe: dict, code: str, seen=None):
    """Цена за мл с учётом состава полуфабриката — как в menu.py bar.*."""
    seen = seen or set()
    product = products.get(code)
    if not product or code in seen:
        return None
    lines = recipe.get(code)
    if lines:
        total, complete = 0.0, True
        for line in lines:
            sub = product_price_ml(products, recipe, line["product"], seen | {code})
            if sub is None:
                complete = False
                continue
            total += line["ml"] * sub
        if complete and total > 0 and product["volume"]:
            return total / (product["volume"] * 1000)
    price, volume = product["price"], product["volume"]
    if price is not None and volume:
        return price / (volume * 1000)
    return None


def wipe(cur) -> None:
    """Чистит меню, продукты и связанные с продуктами демо-данные.

    Порядок важен: на bc_products висят RESTRICT-ссылки склада, приходов и
    переучётов. На реальном стенде скрипт без --replace не запустится.
    """
    for table in ("bc_recipe_lines", "bc_semi_lines", "bc_stock_moves",
                  "bc_recount_items", "bc_recounts", "bc_delivery_lines",
                  "bc_deliveries", "bc_shop_items", "bc_shop_purchases",
                  "bc_items", "bc_categories", "bc_products"):
        cur.execute(f"DELETE FROM {table}")


def import_catalog(cur, products: dict, recipe: dict, items: list) -> dict:
    names = list(OrderedDict.fromkeys(i["category"] for i in items))
    col1, col2, col3, rest = ordered_columns(names)

    category_ids = {}
    sort = 0
    for column, group in ((1, col1), (2, col2), (3, col3 + rest)):
        for name in group:
            sort += 1
            cur.execute(
                "INSERT INTO bc_categories (name_ru, name_en, sort, column_no, "
                "visible_internal, visible_public, page_break, major) "
                "VALUES (%s, '', %s, %s, TRUE, TRUE, FALSE, %s) RETURNING id",
                (name, sort, column, name in MAJOR))
            row = cur.fetchone()
            category_ids[name] = row["id"]

    product_ids = {}
    for product in products.values():
        cur.execute(
            "INSERT INTO bc_products (name, category, volume, unit, price, "
            "supplier, purchase_group, is_semi) "
            "VALUES (%s, %s, %s, %s, %s, %s, %s, %s) RETURNING id",
            (product["name"], product["category"], product["volume"],
             product["unit"], product["price"], product["supplier"],
             product["group"], product["is_semi"]))
        row = cur.fetchone()
        product_ids[product["code"]] = row["id"]

    item_ids = {}
    counters = {}
    for item in items:
        category_id = category_ids.get(item["category"])
        if category_id is None:
            continue
        counters[category_id] = counters.get(category_id, 0) + 1
        cur.execute(
            "INSERT INTO bc_items (category_id, name_ru, name_en, description_ru, "
            "description_en, output, price, bottle_price, sort, visible_internal, "
            "visible_public) "
            "VALUES (%s, %s, '', %s, '', %s, %s, %s, %s, TRUE, TRUE) RETURNING id",
            (category_id, item["name"], item["description"], item["output"],
             item["price"], item["bottle_price"], counters[category_id]))
        row = cur.fetchone()
        item_ids[item["code"]] = row["id"]

    lines = 0
    for code, rows in recipe.items():
        item_id = item_ids.get(code)
        if item_id is None:
            continue
        for index, line in enumerate(rows, start=1):
            product_id = product_ids.get(line["product"])
            if product_id is None:
                continue
            cur.execute(
                "INSERT INTO bc_recipe_lines (item_id, product_id, qty, sort) "
                "VALUES (%s, %s, %s, %s)",
                (item_id, product_id, line["ml"], index))
            lines += 1

    # Полуфабрикаты: состав и цена из компонентов. Если компонент без цены —
    # остаётся цена из мастер-файла, иначе себестоимость молча станет нулём.
    semi_lines = 0
    for code, product in products.items():
        if not product["is_semi"]:
            continue
        rows = recipe.get(code) or []
        for index, line in enumerate(rows, start=1):
            component_id = product_ids.get(line["product"])
            if component_id is None:
                continue
            cur.execute(
                "INSERT INTO bc_semi_lines (semi_id, component_id, qty, sort) "
                "VALUES (%s, %s, %s, %s)",
                (product_ids[code], component_id, line["ml"], index))
            semi_lines += 1
        per_ml = product_price_ml(products, recipe, code)
        if per_ml is not None and product["volume"]:
            price = round(per_ml * product["volume"] * 1000, 2)
            cur.execute("UPDATE bc_products SET price=%s WHERE id=%s",
                         (price, product_ids[code]))

    return {
        "categories": len(category_ids),
        "items": len(item_ids),
        "products": len(product_ids),
        "recipe_lines": lines,
        "semi_lines": semi_lines,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--catalog", default="/var/www/ttn-catalog/catalog.xlsx")
    parser.add_argument("--env", default="/var/www/barchecker/app.env")
    parser.add_argument("--replace", action="store_true",
                        help="стереть текущее меню, продукты и складские демо-данные")
    parser.add_argument("--dry-run", action="store_true",
                        help="только прочитать мастер-файл и показать объём")
    args = parser.parse_args()

    env = read_env(args.env)
    dsn = env.get("DATABASE_URL")
    if not dsn:
        print("В app.env нет DATABASE_URL", file=sys.stderr)
        return 2

    products, recipe, items = read_catalog(args.catalog)
    if not items:
        print("В мастер-файле нет позиций меню", file=sys.stderr)
        return 2
    if args.dry_run:
        print(f"Мастер-файл: продуктов {len(products)}, позиций {len(items)}, "
              f"строк состава {sum(len(v) for v in recipe.values())}")
        return 0

    conn = psycopg2.connect(dsn, sslmode="require")
    cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
    try:
        cur.execute("SELECT COUNT(*) AS n FROM bc_items")
        existing = cur.fetchone()["n"]
        if existing and not args.replace:
            print(f"В базе уже {existing} позиций меню. Добавьте --replace, "
                  f"если это осознанная замена.", file=sys.stderr)
            return 2

        if args.replace:
            wipe(cur)
        summary = import_catalog(cur, products, recipe, items)
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        cur.close()
        conn.close()

    print("Импорт завершён:", ", ".join(f"{k}={v}" for k, v in summary.items()))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
