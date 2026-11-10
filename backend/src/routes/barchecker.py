"""BarChecker: настройки заведения, конструктор меню и публичное меню.

Отдельный продукт для бара: категории, позиции, русский/английский, печать A5
и QR на публичную страницу. Не зависит от мастер-файла Excel и от логистики.
"""

import io
import math
import re
import os
import uuid
from datetime import date, timedelta
from pathlib import Path

import qrcode
from fastapi import APIRouter, Depends, File, HTTPException, Query, Request, UploadFile
from fastapi.responses import FileResponse, Response
from PIL import Image
from pydantic import BaseModel

from .. import ocr
from ..auth import verify_bar_admin, verify_bar_user
from ..config import BC_DATA_DIR
from ..db import get_db

router = APIRouter(tags=["barchecker"])

LANGS = ("ru", "en")
MAX_LOGO_BYTES = 2 * 1024 * 1024
MAX_SCAN_BYTES = 30 * 1024 * 1024


class SettingsIn(BaseModel):
    venue_name: str = ""
    venue_short: str = ""
    logo_url: str = ""
    accent: str = "#c9a24a"
    theme: str = "warm"
    currency: str = "BYN"
    default_lang: str = "ru"


class CategoryIn(BaseModel):
    name_ru: str = ""
    name_en: str = ""
    column_no: int = 1
    visible_internal: bool = True
    visible_public: bool = True
    page_break: bool = False
    major: bool = False


class ItemIn(BaseModel):
    category_id: int
    name_ru: str = ""
    name_en: str = ""
    description_ru: str = ""
    description_en: str = ""
    output: str = ""
    price: float | None = None
    bottle_price: float | None = None
    visible_internal: bool = True
    visible_public: bool = True


class ProductIn(BaseModel):
    name: str = ""
    category: str = ""
    volume: float | None = None
    unit: str = "л"
    price: float | None = None
    supplier: str = ""
    purchase_group: str = ""


class RecipeLineIn(BaseModel):
    product_id: int
    qty: float


class RecipeIn(BaseModel):
    lines: list[RecipeLineIn] = []


class DeliveryLineIn(BaseModel):
    product_id: int
    qty: float
    price_net: float


class DeliveryIn(BaseModel):
    supplier: str = ""
    doc_no: str = ""
    doc_date: str
    vat_pct: float = 20
    note: str = ""
    lines: list[DeliveryLineIn] = []


class RecountItemIn(BaseModel):
    product_id: int
    actual_base: float | None = None


class RecountItemsIn(BaseModel):
    items: list[RecountItemIn] = []


class RecountCompleteIn(BaseModel):
    items: list[RecountItemIn] = []
    revenue: float | None = None
    note: str = ""


class SemiLineIn(BaseModel):
    component_id: int
    qty: float


class SemiIn(BaseModel):
    name: str = ""
    volume: float | None = None
    unit: str = "л"
    lines: list[SemiLineIn] = []


class SemiRecipeIn(BaseModel):
    lines: list[SemiLineIn] = []


class ShopItemIn(BaseModel):
    product_id: int | None = None
    name: str = ""
    qty: float = 0
    unit: str = "шт"
    price: float = 0
    is_stock: bool = False
    expense_category: str = ""


class ShopIn(BaseModel):
    date: str
    store: str = ""
    note: str = ""
    items: list[ShopItemIn] = []


class RevenueIn(BaseModel):
    month: str
    amount: float = 0
    note: str = ""


class ExpenseIn(BaseModel):
    date: str
    category: str = ""
    amount: float = 0
    note: str = ""


def _clean(value, limit=200) -> str:
    return " ".join(str(value or "").split())[:limit]


_OUTPUT_UNITS = {
    "мл": ("мл", 1.0), "ml": ("мл", 1.0), "л": ("мл", 1000.0), "l": ("мл", 1000.0),
    "г": ("г", 1.0), "гр": ("г", 1.0), "кг": ("г", 1000.0), "шт": ("шт", 1.0),
}


def _item_output(value: str) -> str:
    """Выход позиции: число + единица, по умолчанию мл. Для коктейля — 100 мл.

    Пустой выход допустим: в карте бара у бутылочных напитков и кофе его нет,
    и позиция от этого не перестаёт быть позицией.
    """
    text = _clean(value, 60)
    if not text:
        return ""
    match = re.fullmatch(r"(\d+(?:[.,]\d+)?)\s*(мл|ml|л|l|г|гр|кг|шт)?", text, re.I)
    if not match:
        raise HTTPException(400, detail="Выход: число и единица — мл, г или шт")
    amount = float(match.group(1).replace(",", "."))
    if not math.isfinite(amount) or amount <= 0:
        raise HTTPException(400, detail="Выход должен быть больше нуля")
    unit = (match.group(2) or "мл").lower()
    label, factor = _OUTPUT_UNITS[unit]
    amount = round(amount * factor, 3)
    shown = f"{amount:g}"
    return f"{shown} {label}"


def _settings(conn) -> dict:
    row = conn.execute("SELECT * FROM bc_settings WHERE id = 1").fetchone()
    if row is None:
        return {
            "venue_name": "BarChecker", "venue_short": "BarChecker",
            "logo_url": "", "accent": "#c9a24a", "theme": "warm",
            "currency": "BYN", "default_lang": "ru",
        }
    data = dict(row)
    data["default_lang"] = data.get("default_lang") if data.get("default_lang") in LANGS else "ru"
    return data


def _localized(row: dict, lang: str, field: str) -> str:
    if lang == "en":
        return str(row.get(f"{field}_en") or row.get(f"{field}_ru") or "")
    return str(row.get(f"{field}_ru") or "")


def _category(conn, category_id: int):
    row = conn.execute(
        "SELECT * FROM bc_categories WHERE id = %s", (category_id,)).fetchone()
    if row is None:
        raise HTTPException(404, detail="Категория не найдена")
    return row


def _item(conn, item_id: int):
    row = conn.execute("SELECT * FROM bc_items WHERE id = %s", (item_id,)).fetchone()
    if row is None:
        raise HTTPException(404, detail="Позиция не найдена")
    return row


def _product(conn, product_id: int):
    row = conn.execute("SELECT * FROM bc_products WHERE id = %s", (product_id,)).fetchone()
    if row is None:
        raise HTTPException(404, detail="Продукт не найден")
    return row


def _line_cost(product: dict, qty: float) -> float:
    """Себестоимость строки состава: мл/г переводятся в долю упаковки."""
    price = product.get("price")
    volume = product.get("volume")
    if price is None:
        return 0.0
    price = float(price)
    if product.get("unit") == "шт":
        return qty * price
    if not volume:
        return 0.0
    return qty / (float(volume) * 1000) * price


def _recipe(conn, item_id: int) -> list:
    rows = conn.execute(
        "SELECT r.*, p.name, p.unit, p.volume, p.price, p.supplier "
        "FROM bc_recipe_lines r JOIN bc_products p ON p.id = r.product_id "
        "WHERE r.item_id = %s ORDER BY r.sort, r.id", (item_id,)).fetchall()
    out = []
    for row in rows:
        cost = _line_cost(dict(row), float(row["qty"] or 0))
        out.append({
            "product_id": row["product_id"],
            "name": row["name"],
            "qty": float(row["qty"] or 0),
            "unit": row["unit"],
            "volume": row["volume"],
            "price": float(row["price"]) if row["price"] is not None else None,
            "supplier": row["supplier"],
            "cost": round(cost, 3),
        })
    return out


def _semi_lines(conn, semi_id: int) -> list:
    rows = conn.execute(
        "SELECT l.*, p.name, p.unit, p.volume, p.price, p.is_semi "
        "FROM bc_semi_lines l JOIN bc_products p ON p.id = l.component_id "
        "WHERE l.semi_id=%s ORDER BY l.sort, l.id", (semi_id,)).fetchall()
    out = []
    for row in rows:
        qty = float(row["qty"] or 0)
        line = dict(row)
        line["qty"] = qty
        line["price"] = float(line["price"]) if line["price"] is not None else None
        line["cost"] = _line_cost(line, qty)
        out.append(line)
    return out


def _semi_cost(conn, semi_id: int, stack: set[int] | None = None) -> tuple[float, bool]:
    """Стоимость партии полуфабриката и признак «все компоненты с ценой»."""
    stack = stack or set()
    if semi_id in stack:
        raise HTTPException(400, detail="Полуфабрикат не может содержать себя")
    stack = stack | {semi_id}
    total = 0.0
    complete = True
    for line in _semi_lines(conn, semi_id):
        if line["is_semi"]:
            price, nested_complete = _semi_cost(conn, line["component_id"], stack)
            complete = complete and nested_complete
        else:
            price = line["price"]
        if price is None:
            complete = False
            continue
        total += _line_cost({**line, "price": price}, line["qty"])
    return round(total, 2), complete


def _recompute_semis(conn) -> None:
    rows = conn.execute(
        "SELECT id FROM bc_products WHERE is_semi ORDER BY id").fetchall()
    for row in rows:
        cost, complete = _semi_cost(conn, row["id"])
        conn.execute(
            "UPDATE bc_products SET price=%s WHERE id=%s",
            (cost if complete else None, row["id"]))


def _semi_dict(conn, row) -> dict:
    data = _product_dict(row)
    lines = _semi_lines(conn, row["id"])
    data["lines"] = lines
    data["cost"] = float(data["price"]) if data["price"] is not None else None
    return data


def _semi_product(conn, semi_id: int):
    row = conn.execute(
        "SELECT * FROM bc_products WHERE id=%s AND is_semi", (semi_id,)).fetchone()
    if row is None:
        raise HTTPException(404, detail="Полуфабрикат не найден")
    return row


def _product_dict(row) -> dict:
    data = dict(row)
    data["price"] = float(data["price"]) if data["price"] is not None else None
    return data


# ------------------------------------------------------------------ приходы


def _parse_doc_date(value: str) -> date:
    try:
        return date.fromisoformat(str(value or "").strip())
    except ValueError:
        raise HTTPException(400, detail="Дата документа должна быть в формате ГГГГ-ММ-ДД")


def _parse_month(value: str) -> date:
    try:
        return date.fromisoformat(f"{str(value or '').strip()}-01")
    except ValueError:
        raise HTTPException(400, detail="Месяц должен быть в формате ГГГГ-ММ")


def _gross_price(net: float, vat_pct: float) -> float:
    """Цена с НДС из цены без НДС; НДС в счёте всегда указан отдельной колонкой."""
    return round(float(net) * (1 + max(0.0, float(vat_pct)) / 100), 2)


def _base_qty(qty: float, unit: str, volume: float | None) -> float:
    """Количество в базовых единицах: мл/г для веса и объёма, штуки для штук."""
    if unit == "шт":
        return round(float(qty), 3)
    return round(float(qty) * float(volume or 0) * 1000, 3)


def _delivery_dict(row) -> dict:
    data = dict(row)
    data["doc_date"] = data["doc_date"].isoformat() if data.get("doc_date") else ""
    data["vat_pct"] = float(data["vat_pct"] or 0)
    data["total_net"] = float(data["total_net"] or 0)
    data["total_gross"] = float(data["total_gross"] or 0)
    data["positions"] = int(data.get("positions") or 0)
    data["created_at"] = (data["created_at"].isoformat()
                          if data.get("created_at") else "")
    return data


def _delivery_lines(conn, delivery_id: int) -> list:
    rows = conn.execute(
        "SELECT * FROM bc_delivery_lines WHERE delivery_id=%s ORDER BY sort, id",
        (delivery_id,)).fetchall()
    lines = []
    for row in rows:
        line = dict(row)
        line["qty"] = float(line["qty"] or 0)
        line["price_net"] = float(line["price_net"] or 0)
        line["price_gross"] = float(line["price_gross"] or 0)
        line["total_net"] = float(line["total_net"] or 0)
        line["total_gross"] = float(line["total_gross"] or 0)
        lines.append(line)
    return lines


def _delivery_detail(conn, delivery_id: int) -> dict:
    row = conn.execute(
        "SELECT d.*, (SELECT COUNT(*) FROM bc_delivery_lines l "
        "WHERE l.delivery_id = d.id) AS positions "
        "FROM bc_deliveries d WHERE d.id=%s", (delivery_id,)).fetchone()
    if row is None:
        raise HTTPException(404, detail="Приход не найден")
    data = _delivery_dict(row)
    data["lines"] = _delivery_lines(conn, delivery_id)
    return data


# ------------------------------------------------------------------- сканы


def _read_scan(file: UploadFile) -> bytes:
    if not ocr.ocr_available():
        raise HTTPException(
            503, detail="Распознавание не настроено: добавьте TTN_OCR_API_KEY в app.env")
    data = file.file.read()
    if not data:
        raise HTTPException(400, detail="Файл пустой")
    if len(data) > MAX_SCAN_BYTES:
        raise HTTPException(413, detail="Файл больше 30 МБ")
    if not (data[:4] == b"%PDF" or data[:2] in (b"\xff\xd8", b"\x89P")):
        raise HTTPException(400, detail="Нужен PDF или фото (JPG/PNG)")
    return data


def _match_score(raw_name: str, ocr_volume, product) -> float:
    from rapidfuzz import fuzz
    score = fuzz.token_set_ratio(
        ocr.clean_name(raw_name), ocr.clean_name(product["name"]))
    if ocr_volume and product["volume"]:
        diff = abs(float(ocr_volume) - float(product["volume"])) / max(
            float(ocr_volume), float(product["volume"]))
        if diff <= 0.05:
            score += 15
        elif diff >= 0.2:
            score -= 20
    return max(0.0, min(100.0, score))


def _match_products(conn, raw_name: str, volume=None, limit: int = 3) -> list:
    products = conn.execute(
        "SELECT * FROM bc_products WHERE is_semi=FALSE").fetchall()
    scored = []
    for product in products:
        score = _match_score(raw_name, volume, product)
        if score > 0:
            scored.append((score, product))
    scored.sort(key=lambda item: -item[0])
    return [{
        "product_id": product["id"],
        "name": product["name"],
        "volume": float(product["volume"]) if product["volume"] is not None else None,
        "unit": product["unit"],
        "score": round(score, 1),
    } for score, product in scored[:limit]]


@router.post("/admin/scan/ttn")
def scan_ttn(file: UploadFile = File(...), _=Depends(verify_bar_user)):
    """Скан ТТН → документы с позициями и подсказками продуктов. Без записи в БД."""
    data = _read_scan(file)
    try:
        result = ocr.scan_ttn(data)
    except ocr.TtnError as e:
        raise HTTPException(422, detail=str(e))
    with get_db() as conn:
        documents = []
        for doc in result["documents"]:
            lines = []
            for line in doc["lines"]:
                candidates = _match_products(conn, line["raw_name"], line["volume"])
                best = candidates[0] if candidates else None
                matched = best if best and best["score"] >= 68 else None
                lines.append({
                    **line,
                    "name": matched["name"] if matched else line["raw_name"],
                    "product_id": matched["product_id"] if matched else None,
                    "volume": matched["volume"] if matched else line["volume"],
                    "unit": matched["unit"] if matched else line["unit"],
                    "match_score": best["score"] if best else 0,
                    "candidates": candidates,
                })
            documents.append({
                **doc,
                "supplier": ocr.clean_supplier(doc["supplier"]),
                "lines": lines,
            })
    return {"documents": documents}


@router.post("/admin/scan/receipt")
def scan_receipt(file: UploadFile = File(...), _=Depends(verify_bar_user)):
    """Фото чека → строки с подсказками продуктов. Без записи в БД."""
    data = _read_scan(file)
    try:
        result = ocr.scan_receipt(data)
    except ocr.TtnError as e:
        raise HTTPException(422, detail=str(e))
    with get_db() as conn:
        lines = []
        for line in result["lines"]:
            volume, _unit = ocr.volume_from_name(line["raw_name"])
            candidates = _match_products(conn, line["raw_name"], volume)
            best = candidates[0] if candidates else None
            matched = best if best and best["score"] >= 68 else None
            lines.append({
                **line,
                "name": matched["name"] if matched else line["raw_name"],
                "product_id": matched["product_id"] if matched else None,
                "volume": matched["volume"] if matched else None,
                "unit": matched["unit"] if matched else line["unit"],
                "is_stock": bool(matched),
                "category": "" if matched else "Прочее",
                "match_score": best["score"] if best else 0,
                "candidates": candidates,
            })
    return {**result, "lines": lines}


# ------------------------------------------------------------------ склад


def _variance_value(unit: str, variance_base, price, volume) -> float:
    """Стоимость расхождения. Цена продукта — за упаковку, не за литр."""
    if variance_base is None or price is None:
        return 0.0
    if unit == "шт":
        return round(float(variance_base) * float(price), 2)
    if not volume:
        return 0.0
    return round(float(variance_base) / (float(volume) * 1000) * float(price), 2)


def _recount_row(conn, recount_id: int):
    row = conn.execute(
        "SELECT * FROM bc_recounts WHERE id=%s", (recount_id,)).fetchone()
    if row is None:
        raise HTTPException(404, detail="Переучёт не найден")
    return row


def _recount_items(conn, recount_id: int) -> list:
    rows = conn.execute(
        "SELECT * FROM bc_recount_items WHERE recount_id=%s ORDER BY name, id",
        (recount_id,)).fetchall()
    items = []
    for row in rows:
        item = dict(row)
        item["expected_base"] = float(item["expected_base"] or 0)
        item["actual_base"] = (float(item["actual_base"])
                               if item["actual_base"] is not None else None)
        item["variance_base"] = (float(item["variance_base"])
                                 if item["variance_base"] is not None else None)
        item["price"] = float(item["price"]) if item["price"] is not None else None
        item["variance_value"] = _variance_value(
            item["unit"], item["variance_base"], item["price"], item["volume"])
        items.append(item)
    return items


def _apply_recount_items(conn, recount_id: int, lines) -> None:
    """Сохраняет замеры черновика. Пустое поле — «ещё не считали», а не ноль."""
    for line in lines:
        row = conn.execute(
            "SELECT * FROM bc_recount_items WHERE recount_id=%s AND product_id=%s",
            (recount_id, line.product_id)).fetchone()
        if row is None:
            raise HTTPException(
                400, detail=f"Продукт {line.product_id} не входит в этот переучёт")
        actual = None
        if line.actual_base is not None:
            actual = round(float(line.actual_base), 3)
            if not math.isfinite(actual) or actual < 0:
                raise HTTPException(
                    400, detail=f"«{row['name']}»: факт не может быть отрицательным")
        variance = None if actual is None else round(
            actual - float(row["expected_base"] or 0), 3)
        conn.execute(
            "UPDATE bc_recount_items SET actual_base=%s, variance_base=%s "
            "WHERE id=%s", (actual, variance, row["id"]))


def _recount_totals(items: list) -> dict:
    shortage = -sum(item["variance_value"] for item in items
                    if item["variance_value"] < 0)
    surplus = sum(item["variance_value"] for item in items
                  if item["variance_value"] > 0)
    return {"shortage_value": round(shortage, 2),
            "surplus_value": round(surplus, 2)}


def _recount_detail(conn, recount_id: int) -> dict:
    row = _recount_row(conn, recount_id)
    items = _recount_items(conn, recount_id)
    data = dict(row)
    for key in ("revenue", "purchases"):
        data[key] = float(data[key]) if data[key] is not None else None
    data["counted_at"] = data["counted_at"].isoformat() if data["counted_at"] else ""
    data["completed_at"] = (data["completed_at"].isoformat()
                            if data["completed_at"] else "")
    data["created_at"] = data["created_at"].isoformat() if data["created_at"] else ""
    data["positions"] = len(items)
    data["counted"] = sum(1 for item in items if item["actual_base"] is not None)
    data.update(_recount_totals(items))
    revenue, purchases = data["revenue"], data["purchases"]
    data["markup"] = (round(revenue / purchases, 2)
                      if revenue and purchases else None)
    data["foodcost"] = (round(purchases / revenue * 100, 1)
                        if revenue and purchases else None)
    data["items"] = items
    return data


def _recount_list_row(row) -> dict:
    data = dict(row)
    for key in ("revenue", "purchases", "shortage_value", "surplus_value"):
        data[key] = float(data[key]) if data.get(key) is not None else 0.0
    data["shortage_value"] = abs(round(data["shortage_value"], 2))
    data["surplus_value"] = round(data["surplus_value"], 2)
    data["counted_at"] = data["counted_at"].isoformat() if data["counted_at"] else ""
    data["completed_at"] = (data["completed_at"].isoformat()
                            if data["completed_at"] else "")
    data["created_at"] = data["created_at"].isoformat() if data["created_at"] else ""
    data["positions"] = int(data["positions"] or 0)
    data["counted"] = int(data["counted"] or 0)
    revenue, purchases = data["revenue"], data["purchases"]
    data["markup"] = (round(revenue / purchases, 2)
                      if revenue and purchases else None)
    data["foodcost"] = (round(purchases / revenue * 100, 1)
                        if revenue and purchases else None)
    return data


def _stock_row(row) -> dict:
    data = _product_dict(row)
    stock_base = round(float(data.get("stock_base") or 0), 3)
    data["stock_base"] = stock_base
    data["stock_display"] = round(
        stock_base if data["unit"] == "шт" else stock_base / 1000, 3)
    if data["price"] is None:
        data["stock_value"] = 0.0
    elif data["unit"] == "шт":
        data["stock_value"] = round(stock_base * float(data["price"]), 2)
    elif data["volume"]:
        # Цена в карточке — за упаковку (0,7 л), а остаток хранится в мл.
        data["stock_value"] = round(
            stock_base / (float(data["volume"]) * 1000) * float(data["price"]), 2)
    else:
        data["stock_value"] = 0.0
    return data


def _next_sort(conn, table: str, where: str = "", params=()) -> int:
    row = conn.execute(
        f"SELECT COALESCE(MAX(sort), 0) + 1 AS n FROM {table} {where}", params
    ).fetchone()
    return int(row["n"])


# ------------------------------------------------------------------ публичное


@router.get("/public/settings")
def public_settings():
    with get_db() as conn:
        s = _settings(conn)
    return {
        "venue_name": s["venue_name"],
        "venue_short": s["venue_short"] or s["venue_name"],
        "logo_url": s["logo_url"],
        "accent": s["accent"],
        "theme": s["theme"],
        "currency": s["currency"],
        "default_lang": s["default_lang"],
    }


@router.get("/public/menu")
def public_menu(lang: str = Query("ru", pattern="^(ru|en)$")):
    """Меню для гостей: без себестоимости, склада и служебных полей."""
    with get_db() as conn:
        s = _settings(conn)
        cats = conn.execute(
            "SELECT * FROM bc_categories WHERE visible_public = TRUE "
            "ORDER BY sort, id").fetchall()
        items = conn.execute(
            "SELECT * FROM bc_items WHERE visible_public = TRUE "
            "ORDER BY category_id, sort, id").fetchall()
    by_cat = {}
    for row in items:
        by_cat.setdefault(row["category_id"], []).append(row)
    out = []
    for cat in cats:
        rows = by_cat.get(cat["id"]) or []
        if not rows:
            continue
        out.append({
            "id": cat["id"],
            "name": _localized(dict(cat), lang, "name"),
            "column_no": cat["column_no"],
            "page_break": cat["page_break"],
            "major": cat["major"],
            "items": [{
                "id": it["id"],
                "name": _localized(dict(it), lang, "name"),
                "description": _localized(dict(it), lang, "description"),
                "output": it["output"],
                "price": float(it["price"]) if it["price"] is not None else None,
                "bottle_price": (float(it["bottle_price"])
                                 if it["bottle_price"] is not None else None),
            } for it in rows],
        })
    return {
        "venue": {
            "name": s["venue_name"],
            "short": s["venue_short"] or s["venue_name"],
            "logo_url": s["logo_url"],
            "accent": s["accent"],
            "theme": s["theme"],
            "currency": s["currency"],
        },
        "lang": lang,
        "categories": out,
    }


@router.get("/public/qr")
def public_qr(request: Request, lang: str = Query("ru", pattern="^(ru|en)$")):
    """QR на публичное меню этого экземпляра (PNG, кешируется браузером)."""
    proto = request.headers.get("x-forwarded-proto") or request.url.scheme
    host = request.headers.get("host") or request.url.netloc
    url = f"{proto}://{host}/#/menu?lang={lang}"
    qr = qrcode.QRCode(version=None, box_size=10, border=2,
                       error_correction=qrcode.constants.ERROR_CORRECT_M)
    qr.add_data(url)
    qr.make(fit=True)
    img = qr.make_image(fill_color="black", back_color="white")
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return Response(
        content=buf.getvalue(), media_type="image/png",
        headers={"Cache-Control": "public, max-age=86400"})


@router.get("/public/logo/{name}")
def public_logo(name: str):
    safe = os.path.basename(name)
    path = Path(BC_DATA_DIR) / "brand" / safe
    if not path.exists():
        raise HTTPException(404, detail="Логотип не найден")
    return FileResponse(path)


# ------------------------------------------------------------------ админка


@router.get("/admin/settings")
def admin_settings(_=Depends(verify_bar_admin)):
    with get_db() as conn:
        return _settings(conn)


@router.put("/admin/settings")
def update_settings(data: SettingsIn, _=Depends(verify_bar_admin)):
    name = _clean(data.venue_name, 120)
    if not name:
        raise HTTPException(400, detail="Укажите название заведения")
    accent = _clean(data.accent, 20) or "#c9a24a"
    if not accent.startswith("#") or len(accent) not in (4, 7):
        raise HTTPException(400, detail="Цвет должен быть в формате #RRGGBB")
    default_lang = data.default_lang if data.default_lang in LANGS else "ru"
    with get_db() as conn:
        conn.execute(
            "UPDATE bc_settings SET venue_name=%s, venue_short=%s, logo_url=%s, "
            "accent=%s, theme=%s, currency=%s, default_lang=%s, updated_at=NOW() "
            "WHERE id=1",
            (name, _clean(data.venue_short, 40) or name, _clean(data.logo_url, 500),
             accent, _clean(data.theme, 20) or "warm",
             _clean(data.currency, 8) or "BYN", default_lang))
        conn.commit()
    return {"ok": True}


@router.post("/admin/logo")
def upload_logo(file: UploadFile = File(...), _=Depends(verify_bar_admin)):
    data = file.file.read()
    if not data:
        raise HTTPException(400, detail="Пустой файл")
    if len(data) > MAX_LOGO_BYTES:
        raise HTTPException(413, detail="Логотип больше 2 МБ")
    try:
        probe = Image.open(io.BytesIO(data))
        fmt = (probe.format or "").upper()
        probe.verify()
    except Exception:
        raise HTTPException(400, detail="Не удалось прочитать изображение")
    ext = {"PNG": ".png", "JPEG": ".jpg", "WEBP": ".webp"}.get(fmt)
    if not ext:
        raise HTTPException(400, detail="Нужен PNG, JPEG или WebP")
    image = Image.open(io.BytesIO(data))
    width, height = image.size
    if width < 32 or height < 32:
        raise HTTPException(400, detail="Логотип слишком маленький: минимум 32 × 32 px")
    if width > 2048 or height > 2048:
        raise HTTPException(
            413, detail="Логотип больше 2048 × 2048 px — уменьшите изображение")
    folder = Path(BC_DATA_DIR) / "brand"
    folder.mkdir(parents=True, exist_ok=True)
    name = f"logo-{uuid.uuid4().hex}{ext}"
    (folder / name).write_bytes(data)
    url = f"/api/bc/public/logo/{name}"
    with get_db() as conn:
        conn.execute("UPDATE bc_settings SET logo_url=%s, updated_at=NOW() WHERE id=1",
                     (url,))
        conn.commit()
    return {"ok": True, "logo_url": url, "width": width, "height": height}


@router.get("/admin/menu")
def admin_menu(_=Depends(verify_bar_user)):
    with get_db() as conn:
        cats = conn.execute(
            "SELECT * FROM bc_categories ORDER BY sort, id").fetchall()
        items = conn.execute(
            "SELECT * FROM bc_items ORDER BY category_id, sort, id").fetchall()
        products = conn.execute(
            "SELECT * FROM bc_products ORDER BY category, name, volume").fetchall()
        settings = _settings(conn)
        recipes = {row["id"]: _recipe(conn, row["id"]) for row in items}
    by_cat = {}
    for row in items:
        by_cat.setdefault(row["category_id"], []).append(dict(row))
    out = []
    for cat in cats:
        data = dict(cat)
        data["items"] = []
        for raw in by_cat.get(cat["id"], []):
            it = dict(raw)
            it["price"] = float(it["price"]) if it["price"] is not None else None
            it["bottle_price"] = (float(it["bottle_price"])
                                  if it["bottle_price"] is not None else None)
            recipe = recipes.get(it["id"]) or []
            cost = round(sum(line["cost"] for line in recipe), 3)
            it["recipe"] = recipe
            it["cost"] = cost if recipe else None
            it["margin"] = (round(it["price"] - cost, 2)
                            if it["price"] is not None and recipe else None)
            it["markup_pct"] = (round((it["price"] - cost) / cost * 100, 1)
                                if it["price"] is not None and cost > 0 else None)
            data["items"].append(it)
        out.append(data)
    return {
        "settings": settings,
        "categories": out,
        "products": [_product_dict(p) for p in products],
    }


def _category_out(row) -> dict:
    return dict(row)


@router.post("/admin/categories")
def create_category(data: CategoryIn, _=Depends(verify_bar_user)):
    name = _clean(data.name_ru, 80)
    if not name:
        raise HTTPException(400, detail="Укажите название категории")
    with get_db() as conn:
        sort = _next_sort(conn, "bc_categories")
        row = conn.execute(
            "INSERT INTO bc_categories (name_ru, name_en, sort, column_no, "
            "visible_internal, visible_public, page_break, major) "
            "VALUES (%s,%s,%s,%s,%s,%s,%s,%s) RETURNING *",
            (name, _clean(data.name_en, 80), sort, max(1, min(3, data.column_no)),
             data.visible_internal, data.visible_public, data.page_break,
             data.major)).fetchone()
        conn.commit()
    return _category_out(row)


@router.put("/admin/categories/{category_id}")
def update_category(category_id: int, data: CategoryIn, _=Depends(verify_bar_user)):
    name = _clean(data.name_ru, 80)
    if not name:
        raise HTTPException(400, detail="Укажите название категории")
    with get_db() as conn:
        _category(conn, category_id)
        row = conn.execute(
            "UPDATE bc_categories SET name_ru=%s, name_en=%s, column_no=%s, "
            "visible_internal=%s, visible_public=%s, page_break=%s, major=%s "
            "WHERE id=%s RETURNING *",
            (name, _clean(data.name_en, 80), max(1, min(3, data.column_no)),
             data.visible_internal, data.visible_public, data.page_break,
             data.major, category_id)).fetchone()
        conn.commit()
    return _category_out(row)


@router.delete("/admin/categories/{category_id}")
def delete_category(category_id: int, _=Depends(verify_bar_user)):
    with get_db() as conn:
        _category(conn, category_id)
        conn.execute("DELETE FROM bc_categories WHERE id=%s", (category_id,))
        conn.commit()
    return {"ok": True}


@router.post("/admin/categories/{category_id}/move")
def move_category(category_id: int, direction: str = Query("up", pattern="^(up|down)$"),
                  _=Depends(verify_bar_user)):
    with get_db() as conn:
        row = _category(conn, category_id)
        op = "<" if direction == "up" else ">"
        order = "DESC" if direction == "up" else "ASC"
        other = conn.execute(
            f"SELECT * FROM bc_categories WHERE sort {op} %s ORDER BY sort {order} LIMIT 1",
            (row["sort"],)).fetchone()
        if other:
            conn.execute("UPDATE bc_categories SET sort=%s WHERE id=%s",
                         (other["sort"], row["id"]))
            conn.execute("UPDATE bc_categories SET sort=%s WHERE id=%s",
                         (row["sort"], other["id"]))
            conn.commit()
    return {"ok": True}


@router.post("/admin/items")
def create_item(data: ItemIn, _=Depends(verify_bar_user)):
    name = _clean(data.name_ru, 120)
    if not name:
        raise HTTPException(400, detail="Укажите название позиции")
    with get_db() as conn:
        _category(conn, data.category_id)
        sort = _next_sort(conn, "bc_items", "WHERE category_id=%s", (data.category_id,))
        row = conn.execute(
            "INSERT INTO bc_items (category_id, name_ru, name_en, description_ru, "
            "description_en, output, price, bottle_price, sort, visible_internal, "
            "visible_public) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING *",
            (data.category_id, name, _clean(data.name_en, 120),
             _clean(data.description_ru, 500), _clean(data.description_en, 500),
             _item_output(data.output), data.price, data.bottle_price, sort,
             data.visible_internal, data.visible_public)).fetchone()
        conn.commit()
    return dict(row)


@router.put("/admin/items/{item_id}")
def update_item(item_id: int, data: ItemIn, _=Depends(verify_bar_user)):
    name = _clean(data.name_ru, 120)
    if not name:
        raise HTTPException(400, detail="Укажите название позиции")
    with get_db() as conn:
        _item(conn, item_id)
        _category(conn, data.category_id)
        row = conn.execute(
            "UPDATE bc_items SET category_id=%s, name_ru=%s, name_en=%s, "
            "description_ru=%s, description_en=%s, output=%s, price=%s, "
            "bottle_price=%s, visible_internal=%s, visible_public=%s "
            "WHERE id=%s RETURNING *",
            (data.category_id, name, _clean(data.name_en, 120),
             _clean(data.description_ru, 500), _clean(data.description_en, 500),
             _item_output(data.output), data.price, data.bottle_price,
             data.visible_internal, data.visible_public, item_id)).fetchone()
        conn.commit()
    return dict(row)


@router.delete("/admin/items/{item_id}")
def delete_item(item_id: int, _=Depends(verify_bar_user)):
    with get_db() as conn:
        _item(conn, item_id)
        conn.execute("DELETE FROM bc_items WHERE id=%s", (item_id,))
        conn.commit()
    return {"ok": True}


@router.post("/admin/items/{item_id}/move")
def move_item(item_id: int, direction: str = Query("up", pattern="^(up|down)$"),
              _=Depends(verify_bar_user)):
    with get_db() as conn:
        row = _item(conn, item_id)
        op = "<" if direction == "up" else ">"
        order = "DESC" if direction == "up" else "ASC"
        other = conn.execute(
            f"SELECT * FROM bc_items WHERE category_id=%s AND sort {op} %s "
            f"ORDER BY sort {order} LIMIT 1",
            (row["category_id"], row["sort"])).fetchone()
        if other:
            conn.execute("UPDATE bc_items SET sort=%s WHERE id=%s",
                         (other["sort"], row["id"]))
            conn.execute("UPDATE bc_items SET sort=%s WHERE id=%s",
                         (row["sort"], other["id"]))
            conn.commit()
    return {"ok": True}


# ------------------------------------------------------------------ продукты


def _product_fields(data: ProductIn):
    name = _clean(data.name, 160)
    if not name:
        raise HTTPException(400, detail="Укажите название продукта")
    unit = data.unit if data.unit in ("л", "кг", "шт") else "л"
    volume = data.volume
    if volume is not None and volume <= 0:
        raise HTTPException(400, detail="Объём должен быть больше нуля")
    if data.price is not None and data.price < 0:
        raise HTTPException(400, detail="Цена не может быть отрицательной")
    return (name, _clean(data.category, 80), volume, unit, data.price,
            _clean(data.supplier, 120), _clean(data.purchase_group, 80))


@router.get("/admin/products")
def list_products(_=Depends(verify_bar_user)):
    with get_db() as conn:
        rows = conn.execute(
            "SELECT * FROM bc_products WHERE is_semi=FALSE "
            "ORDER BY category, name, volume").fetchall()
    return {"products": [_product_dict(r) for r in rows]}


@router.post("/admin/products")
def create_product(data: ProductIn, _=Depends(verify_bar_user)):
    fields = _product_fields(data)
    with get_db() as conn:
        row = conn.execute(
            "INSERT INTO bc_products (name, category, volume, unit, price, supplier, "
            "purchase_group) VALUES (%s,%s,%s,%s,%s,%s,%s) RETURNING *",
            fields).fetchone()
        conn.commit()
    return _product_dict(row)


@router.put("/admin/products/{product_id}")
def update_product(product_id: int, data: ProductIn, _=Depends(verify_bar_user)):
    fields = _product_fields(data)
    with get_db() as conn:
        old = _product(conn, product_id)
        if old["is_semi"]:
            raise HTTPException(400, detail="Это полуфабрикат — правьте его в разделе «Полуфабрикаты»")
        # Объём и единица — часть формулы остатка. После первого прихода или
        # переучёта их смена превратила бы 1400 мл в 1400 штук.
        if (fields[3] != old["unit"]
                or float(fields[2] or 0) != float(old["volume"] or 0)):
            moves = conn.execute(
                "SELECT COUNT(*) AS n FROM bc_stock_moves WHERE product_id=%s",
                (product_id,)).fetchone()["n"]
            lines = conn.execute(
                "SELECT COUNT(*) AS n FROM bc_delivery_lines WHERE product_id=%s",
                (product_id,)).fetchone()["n"]
            counted = conn.execute(
                "SELECT COUNT(*) AS n FROM bc_recount_items WHERE product_id=%s",
                (product_id,)).fetchone()["n"]
            if moves or lines or counted:
                raise HTTPException(
                    409,
                    detail="Объём и единицу нельзя менять: у продукта уже есть приходы или переучёты")
        row = conn.execute(
            "UPDATE bc_products SET name=%s, category=%s, volume=%s, unit=%s, "
            "price=%s, supplier=%s, purchase_group=%s WHERE id=%s RETURNING *",
            (*fields, product_id)).fetchone()
        _recompute_semis(conn)
        conn.commit()
    return _product_dict(row)


@router.delete("/admin/products/{product_id}")
def delete_product(product_id: int, _=Depends(verify_bar_user)):
    with get_db() as conn:
        product = _product(conn, product_id)
        if product["is_semi"]:
            raise HTTPException(409, detail="Полуфабрикат удаляется в своём разделе")
        used = conn.execute(
            "SELECT COUNT(*) AS n FROM bc_recipe_lines WHERE product_id=%s",
            (product_id,)).fetchone()["n"]
        if used:
            raise HTTPException(
                409, detail=f"Продукт используется в {used} составе(ах) — сначала уберите его оттуда")
        received = conn.execute(
            "SELECT COUNT(*) AS n FROM bc_delivery_lines WHERE product_id=%s",
            (product_id,)).fetchone()["n"]
        if received:
            raise HTTPException(
                409, detail=f"Продукт есть в {received} приходе(ах) — сначала удалите приход")
        counted = conn.execute(
            "SELECT COUNT(*) AS n FROM bc_recount_items WHERE product_id=%s",
            (product_id,)).fetchone()["n"]
        if counted:
            raise HTTPException(
                409, detail="Продукт есть в переучёте — удалите черновик или оставьте историю")
        semi_used = conn.execute(
            "SELECT COUNT(*) AS n FROM bc_semi_lines WHERE component_id=%s",
            (product_id,)).fetchone()["n"]
        if semi_used:
            raise HTTPException(
                409, detail="Продукт входит в полуфабрикат — сначала уберите его оттуда")
        shop_used = conn.execute(
            "SELECT COUNT(*) AS n FROM bc_shop_items WHERE product_id=%s",
            (product_id,)).fetchone()["n"]
        if shop_used:
            raise HTTPException(
                409, detail="Продукт есть в покупках магазина — сначала удалите покупку")
        moved = conn.execute(
            "SELECT COUNT(*) AS n FROM bc_stock_moves WHERE product_id=%s",
            (product_id,)).fetchone()["n"]
        if moved:
            raise HTTPException(
                409, detail="У продукта есть движения склада — удалить нельзя")
        conn.execute("DELETE FROM bc_products WHERE id=%s", (product_id,))
        conn.commit()
    return {"ok": True}


# ------------------------------------------------------------ полуфабрикаты


def _replace_semi_lines(conn, semi_id: int, lines) -> None:
    conn.execute("DELETE FROM bc_semi_lines WHERE semi_id=%s", (semi_id,))
    for sort, line in enumerate(lines):
        qty = round(float(line.qty or 0), 3)
        if qty <= 0:
            raise HTTPException(400, detail="Количество компонента должно быть больше нуля")
        if line.component_id == semi_id:
            raise HTTPException(400, detail="Полуфабрикат не может содержать себя")
        _product(conn, line.component_id)
        conn.execute(
            "INSERT INTO bc_semi_lines (semi_id, component_id, qty, sort) "
            "VALUES (%s,%s,%s,%s)",
            (semi_id, line.component_id, qty, sort))


def _semi_fields(data: SemiIn):
    name = _clean(data.name, 160)
    if not name:
        raise HTTPException(400, detail="Укажите название полуфабриката")
    unit = data.unit if data.unit in ("л", "кг") else "л"
    volume = data.volume
    if not volume or volume <= 0:
        raise HTTPException(400, detail="Укажите объём партии")
    return name, float(volume), unit


@router.get("/admin/semis")
def list_semis(_=Depends(verify_bar_user)):
    with get_db() as conn:
        rows = conn.execute(
            "SELECT * FROM bc_products WHERE is_semi ORDER BY name").fetchall()
        return {"semis": [_semi_dict(conn, row) for row in rows]}


@router.post("/admin/semis")
def create_semi(data: SemiIn, _=Depends(verify_bar_user)):
    name, volume, unit = _semi_fields(data)
    if not data.lines:
        raise HTTPException(400, detail="Добавьте компоненты")
    with get_db() as conn:
        row = conn.execute(
            "INSERT INTO bc_products (name, category, volume, unit, price, supplier, "
            "purchase_group, is_semi) VALUES (%s,'',%s,%s,NULL,'','',TRUE) RETURNING *",
            (name, volume, unit)).fetchone()
        _replace_semi_lines(conn, row["id"], data.lines)
        _recompute_semis(conn)
        conn.commit()
        return _semi_dict(conn, _semi_product(conn, row["id"]))


@router.put("/admin/semis/{semi_id}")
def update_semi(semi_id: int, data: SemiIn, _=Depends(verify_bar_user)):
    name, volume, unit = _semi_fields(data)
    with get_db() as conn:
        _semi_product(conn, semi_id)
        conn.execute(
            "UPDATE bc_products SET name=%s, volume=%s, unit=%s WHERE id=%s",
            (name, volume, unit, semi_id))
        if data.lines:
            _replace_semi_lines(conn, semi_id, data.lines)
        _recompute_semis(conn)
        conn.commit()
        return _semi_dict(conn, _semi_product(conn, semi_id))


@router.put("/admin/semis/{semi_id}/recipe")
def save_semi_recipe(semi_id: int, data: SemiRecipeIn,
                     _=Depends(verify_bar_user)):
    with get_db() as conn:
        _semi_product(conn, semi_id)
        _replace_semi_lines(conn, semi_id, data.lines)
        _recompute_semis(conn)
        conn.commit()
        return _semi_dict(conn, _semi_product(conn, semi_id))


@router.delete("/admin/semis/{semi_id}")
def delete_semi(semi_id: int, _=Depends(verify_bar_user)):
    with get_db() as conn:
        _semi_product(conn, semi_id)
        used = conn.execute(
            "SELECT COUNT(*) AS n FROM bc_recipe_lines WHERE product_id=%s",
            (semi_id,)).fetchone()["n"]
        if used:
            raise HTTPException(
                409, detail="Полуфабрикат используется в меню — сначала уберите его оттуда")
        nested = conn.execute(
            "SELECT COUNT(*) AS n FROM bc_semi_lines WHERE component_id=%s",
            (semi_id,)).fetchone()["n"]
        if nested:
            raise HTTPException(
                409, detail="Полуфабрикат входит в другой полуфабрикат — сначала уберите его")
        conn.execute("DELETE FROM bc_products WHERE id=%s", (semi_id,))
        _recompute_semis(conn)
        conn.commit()
    return {"ok": True}


# -------------------------------------------------------------------- приходы


@router.get("/admin/suppliers")
def list_suppliers(_=Depends(verify_bar_user)):
    """Поставщики из уже проведённых приходов и карточек продуктов — для подсказки."""
    with get_db() as conn:
        rows = conn.execute(
            "SELECT supplier FROM ("
            "  SELECT supplier FROM bc_deliveries WHERE supplier <> ''"
            "  UNION SELECT supplier FROM bc_products WHERE supplier <> ''"
            ") AS s ORDER BY supplier").fetchall()
    return {"suppliers": [row["supplier"] for row in rows]}


@router.get("/admin/deliveries")
def list_deliveries(limit: int = Query(100, ge=1, le=500),
                    _=Depends(verify_bar_user)):
    with get_db() as conn:
        rows = conn.execute(
            "SELECT d.*, (SELECT COUNT(*) FROM bc_delivery_lines l "
            "WHERE l.delivery_id = d.id) AS positions "
            "FROM bc_deliveries d "
            "ORDER BY d.doc_date DESC, d.id DESC LIMIT %s", (limit,)).fetchall()
    return {"deliveries": [_delivery_dict(row) for row in rows]}


@router.get("/admin/deliveries/{delivery_id}")
def get_delivery(delivery_id: int, _=Depends(verify_bar_user)):
    with get_db() as conn:
        return _delivery_detail(conn, delivery_id)


@router.post("/admin/deliveries")
def create_delivery(data: DeliveryIn, _=Depends(verify_bar_user)):
    supplier = _clean(data.supplier, 120)
    if not supplier:
        raise HTTPException(400, detail="Укажите поставщика")
    doc_date = _parse_doc_date(data.doc_date)
    vat_pct = round(max(0.0, min(60.0, float(data.vat_pct or 0))), 2)
    if not data.lines:
        raise HTTPException(400, detail="Добавьте хотя бы одну строку прихода")
    with get_db() as conn:
        doc_no = _clean(data.doc_no, 60)
        if doc_no:
            duplicate = conn.execute(
                "SELECT id FROM bc_deliveries "
                "WHERE supplier=%s AND doc_no=%s AND doc_date=%s",
                (supplier, doc_no, doc_date)).fetchone()
            if duplicate is not None:
                raise HTTPException(
                    409,
                    detail="Такой приход уже есть: совпали поставщик, номер и дата")
        currency = str(_settings(conn).get("currency") or "BYN")
        prepared = []
        for index, line in enumerate(data.lines, start=1):
            qty = round(float(line.qty or 0), 3)
            price_net = round(float(line.price_net or 0), 2)
            if qty <= 0:
                raise HTTPException(
                    400, detail=f"Строка {index}: количество должно быть больше нуля")
            if price_net < 0:
                raise HTTPException(
                    400, detail=f"Строка {index}: цена не может быть отрицательной")
            product = _product(conn, line.product_id)
            if product["is_semi"]:
                raise HTTPException(
                    400, detail=f"«{product['name']}» — полуфабрикат, его не приходуют")
            unit = product["unit"]
            volume = product["volume"]
            if unit != "шт" and not volume:
                raise HTTPException(
                    400,
                    detail=f"У продукта «{product['name']}» не задан объём упаковки")
            price_gross = _gross_price(price_net, vat_pct)
            prepared.append({
                "product_id": product["id"],
                "name": product["name"],
                "unit": unit,
                "volume": volume,
                "qty": qty,
                "price_net": price_net,
                "price_gross": price_gross,
                "total_net": round(qty * price_net, 2),
                "total_gross": round(qty * price_gross, 2),
            })
        total_net = round(sum(item["total_net"] for item in prepared), 2)
        total_gross = round(sum(item["total_gross"] for item in prepared), 2)
        row = conn.execute(
            "INSERT INTO bc_deliveries (supplier, doc_no, doc_date, vat_pct, "
            "currency, note, total_net, total_gross) "
            "VALUES (%s,%s,%s,%s,%s,%s,%s,%s) RETURNING *",
            (supplier, doc_no, doc_date, vat_pct, currency,
             _clean(data.note, 300), total_net, total_gross)).fetchone()
        delivery_id = int(row["id"])
        for sort, item in enumerate(prepared):
            conn.execute(
                "INSERT INTO bc_delivery_lines (delivery_id, product_id, name, unit, "
                "volume, qty, price_net, price_gross, total_net, total_gross, sort) "
                "VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)",
                (delivery_id, item["product_id"], item["name"], item["unit"],
                 item["volume"], item["qty"], item["price_net"], item["price_gross"],
                 item["total_net"], item["total_gross"], sort))
            conn.execute(
                "INSERT INTO bc_stock_moves (product_id, qty_base, kind, delivery_id, note) "
                "VALUES (%s,%s,'delivery',%s,%s)",
                (item["product_id"],
                 _base_qty(item["qty"], item["unit"], item["volume"]),
                 delivery_id, f"Приход {doc_no}".strip()))
            # Цена продукта — из прихода, а не из ручной карточки: иначе
            # себестоимость меню живёт своей жизнью и расходится с закупкой.
            conn.execute(
                "UPDATE bc_products SET price=%s, supplier=%s WHERE id=%s",
                (item["price_net"], supplier, item["product_id"]))
        _recompute_semis(conn)
        data_out = _delivery_detail(conn, delivery_id)
        conn.commit()
    return data_out


@router.delete("/admin/deliveries/{delivery_id}")
def delete_delivery(delivery_id: int, _=Depends(verify_bar_user)):
    with get_db() as conn:
        row = conn.execute(
            "SELECT id, created_at FROM bc_deliveries WHERE id=%s",
            (delivery_id,)).fetchone()
        if row is None:
            raise HTTPException(404, detail="Приход не найден")
        locked = conn.execute(
            "SELECT id, status FROM bc_recounts WHERE created_at > %s "
            "ORDER BY created_at LIMIT 1", (row["created_at"],)).fetchone()
        if locked is not None:
            if locked["status"] == "draft":
                raise HTTPException(
                    409, detail="Приход попал в черновик переучёта — сначала удалите черновик")
            raise HTTPException(
                409, detail="Приход уже попал в проведённый переучёт — удалить нельзя")
        product_ids = [item["product_id"] for item in conn.execute(
            "SELECT DISTINCT product_id FROM bc_delivery_lines WHERE delivery_id=%s",
            (delivery_id,)).fetchall()]
        # Строки и складские движения удаляются каскадом — остаток откатывается сам.
        conn.execute("DELETE FROM bc_deliveries WHERE id=%s", (delivery_id,))
        for product_id in product_ids:
            last = conn.execute(
                "SELECT l.price_net FROM bc_delivery_lines l "
                "JOIN bc_deliveries d ON d.id = l.delivery_id "
                "WHERE l.product_id=%s "
                "ORDER BY d.doc_date DESC, d.id DESC, l.id DESC LIMIT 1",
                (product_id,)).fetchone()
            if last is not None:
                conn.execute(
                    "UPDATE bc_products SET price=%s WHERE id=%s",
                    (last["price_net"], product_id))
            else:
                # Других приходов нет — цена из удалённого документа больше не
                # действует. Пустая честнее старой: себестоимость не врёт.
                conn.execute(
                    "UPDATE bc_products SET price=NULL WHERE id=%s", (product_id,))
        _recompute_semis(conn)
        conn.commit()
    return {"ok": True}


# ------------------------------------------------------------------ склад


def _stock_payload(conn) -> dict:
    rows = conn.execute(
        "SELECT p.*, COALESCE(SUM(m.qty_base), 0) AS stock_base "
        "FROM bc_products p "
        "LEFT JOIN bc_stock_moves m ON m.product_id = p.id "
        "WHERE p.is_semi=FALSE "
        "GROUP BY p.id ORDER BY p.category, p.name, p.volume").fetchall()
    last = conn.execute(
        "SELECT counted_at FROM bc_recounts WHERE status='completed' "
        "ORDER BY completed_at DESC LIMIT 1").fetchone()
    items = [_stock_row(row) for row in rows]
    totals = {"value": 0.0, "liters": 0.0, "kg": 0.0, "pieces": 0.0}
    for item in items:
        totals["value"] += item["stock_value"]
        if item["unit"] == "шт":
            totals["pieces"] += item["stock_display"]
        elif item["unit"] == "кг":
            totals["kg"] += item["stock_display"]
        else:
            totals["liters"] += item["stock_display"]
    return {
        "items": items,
        "totals": {key: round(value, 2) for key, value in totals.items()},
        "based_on": last["counted_at"].isoformat() if last and last["counted_at"] else "",
    }


@router.get("/admin/stock")
def get_stock(_=Depends(verify_bar_user)):
    """Текущий остаток — сумма всех движений, без отдельного «остатка» в карточке."""
    with get_db() as conn:
        return _stock_payload(conn)


@router.get("/admin/home")
def admin_home(_=Depends(verify_bar_user)):
    """Главная: что происходит сейчас, без похода по разделам."""
    with get_db() as conn:
        settings = _settings(conn)
        stock = _stock_payload(conn)
        last = conn.execute(
            "SELECT * FROM bc_recounts WHERE status='completed' "
            "ORDER BY completed_at DESC LIMIT 1").fetchone()
        draft = conn.execute(
            "SELECT * FROM bc_recounts WHERE status='draft' LIMIT 1").fetchone()
        week = conn.execute(
            "SELECT COUNT(*) AS n, COALESCE(SUM(total_gross), 0) AS total "
            "FROM bc_deliveries WHERE doc_date >= CURRENT_DATE - 6").fetchone()
        recent = conn.execute(
            "SELECT id, supplier, doc_no, doc_date, total_gross, currency "
            "FROM bc_deliveries ORDER BY doc_date DESC, id DESC LIMIT 4").fetchall()
        products = conn.execute(
            "SELECT COUNT(*) AS n FROM bc_products WHERE is_semi=FALSE").fetchone()["n"]
        no_price = conn.execute(
            "SELECT COUNT(*) AS n FROM bc_products "
            "WHERE price IS NULL AND is_semi=FALSE").fetchone()["n"]
        empty = conn.execute(
            "SELECT COUNT(*) AS n FROM ("
            "  SELECT p.id FROM bc_products p "
            "  LEFT JOIN bc_stock_moves m ON m.product_id = p.id "
            "  WHERE p.is_semi=FALSE "
            "  GROUP BY p.id HAVING COALESCE(SUM(m.qty_base), 0) <= 0"
            ") s").fetchone()["n"]
        last_out = None
        if last is not None:
            detail = _recount_detail(conn, last["id"])
            detail.pop("items", None)
            last_out = detail
        draft_out = None
        if draft is not None:
            items = _recount_items(conn, draft["id"])
            draft_out = {
                "id": draft["id"],
                "created_at": draft["created_at"].isoformat() if draft["created_at"] else "",
                "positions": len(items),
                "counted": sum(1 for item in items if item["actual_base"] is not None),
            }
    attention = []
    if products == 0:
        attention.append({"kind": "products", "text": "Добавьте продукты"})
    if draft_out is not None:
        attention.append({
            "kind": "draft",
            "text": f"Черновик переучёта: посчитано {draft_out['counted']} из {draft_out['positions']}",
        })
    if last_out is None and products > 0:
        attention.append({"kind": "recount", "text": "Переучёт ещё не проводился"})
    if no_price:
        attention.append({"kind": "price", "text": f"{no_price} продуктов без закупочной цены"})
    if empty:
        attention.append({"kind": "stock", "text": f"{empty} продуктов без остатка"})
    return {
        "currency": settings.get("currency") or "BYN",
        "stock": {
            "items": len(stock["items"]),
            "value": stock["totals"]["value"],
            "liters": stock["totals"]["liters"],
            "kg": stock["totals"]["kg"],
            "pieces": stock["totals"]["pieces"],
        },
        "last_recount": last_out,
        "draft": draft_out,
        "week_deliveries": {
            "count": int(week["n"] or 0),
            "total": round(float(week["total"] or 0), 2),
        },
        "recent_deliveries": [{
            "id": row["id"],
            "supplier": row["supplier"],
            "doc_no": row["doc_no"],
            "doc_date": row["doc_date"].isoformat() if row["doc_date"] else "",
            "total_gross": float(row["total_gross"] or 0),
            "currency": row["currency"] or settings.get("currency") or "BYN",
        } for row in recent],
        "attention": attention,
    }


@router.get("/admin/order")
def stock_order(cover_days: int = Query(7, ge=1, le=60),
                _=Depends(verify_bar_admin)):
    """Заявка поставщику: расход между двумя переучётами + текущий остаток."""
    with get_db() as conn:
        recounts = conn.execute(
            "SELECT * FROM bc_recounts WHERE status='completed' "
            "ORDER BY completed_at DESC LIMIT 2").fetchall()
        if len(recounts) < 2:
            return {
                "available": False,
                "reason": "Нужно два проведённых переучёта, чтобы увидеть расход",
                "groups": [], "total": 0.0, "items_count": 0,
            }
        latest, previous = recounts[0], recounts[1]
        days = max(1, (latest["counted_at"].date()
                       - previous["counted_at"].date()).days)
        prev_map = {row["product_id"]: float(row["actual_base"]) for row in conn.execute(
            "SELECT product_id, actual_base FROM bc_recount_items "
            "WHERE recount_id=%s AND actual_base IS NOT NULL", (previous["id"],)).fetchall()}
        last_map = {row["product_id"]: float(row["actual_base"]) for row in conn.execute(
            "SELECT product_id, actual_base FROM bc_recount_items "
            "WHERE recount_id=%s AND actual_base IS NOT NULL", (latest["id"],)).fetchall()}
        stock_map = {row["product_id"]: float(row["stock_base"] or 0) for row in conn.execute(
            "SELECT product_id, COALESCE(SUM(qty_base), 0) AS stock_base "
            "FROM bc_stock_moves GROUP BY product_id").fetchall()}
        arrivals = {row["product_id"]: float(row["qty_base"] or 0) for row in conn.execute(
            "SELECT product_id, SUM(qty_base) AS qty_base FROM bc_stock_moves "
            "WHERE kind IN ('delivery','shop') AND created_at > %s AND created_at <= %s "
            "GROUP BY product_id",
            (previous["counted_at"], latest["counted_at"])).fetchall()}
        products = conn.execute(
            "SELECT * FROM bc_products WHERE is_semi=FALSE "
            "ORDER BY purchase_group, category, name").fetchall()
    groups = {}
    total = 0.0
    items_count = 0
    for product in products:
        pid = product["id"]
        if pid not in prev_map or pid not in last_map:
            continue
        usage = prev_map[pid] + arrivals.get(pid, 0.0) - last_map[pid]
        if usage <= 0:
            continue
        target = usage / days * cover_days
        current = stock_map.get(pid, 0.0)
        need = target - current
        if need <= 1e-9:
            continue
        unit = product["unit"]
        volume = product["volume"]
        pack_base = 1.0 if unit == "шт" else float(volume or 0) * 1000
        if pack_base <= 0:
            continue
        packs = math.ceil(need / pack_base - 1e-9)
        price = float(product["price"]) if product["price"] is not None else None
        group = (product["purchase_group"] or product["category"] or "Без группы").strip()
        groups.setdefault(group, []).append({
            "product_id": pid,
            "name": product["name"],
            "volume": float(volume) if volume is not None else None,
            "unit": unit,
            "packs": packs,
            "supplier": product["supplier"],
            "price": price,
            "sum": round(packs * price, 2) if price is not None else 0.0,
            "stock_display": round(current / 1000, 3) if unit != "шт" else current,
            "usage_display": round(usage / (1000 if unit != "шт" else 1), 3),
            "need_display": round(need / (1000 if unit != "шт" else 1), 3),
        })
        total += packs * price if price is not None else 0.0
        items_count += 1
    out = []
    for group, rows in sorted(groups.items()):
        rows.sort(key=lambda row: row["name"].lower())
        out.append({
            "group": group,
            "items": rows,
            "sum": round(sum(row["sum"] for row in rows), 2),
        })
    return {
        "available": True,
        "reason": "",
        "period_days": days,
        "cover_days": cover_days,
        "data_from": previous["counted_at"].isoformat(),
        "data_to": latest["counted_at"].isoformat(),
        "groups": out,
        "total": round(total, 2),
        "items_count": items_count,
    }


@router.get("/admin/recounts")
def list_recounts(limit: int = Query(50, ge=1, le=200),
                  _=Depends(verify_bar_user)):
    with get_db() as conn:
        rows = conn.execute(
            "SELECT r.*, "
            "(SELECT COUNT(*) FROM bc_recount_items i WHERE i.recount_id=r.id) "
            "  AS positions, "
            "(SELECT COUNT(*) FROM bc_recount_items i WHERE i.recount_id=r.id "
            "  AND i.actual_base IS NOT NULL) AS counted, "
            "COALESCE((SELECT SUM(CASE WHEN i.variance_base < 0 "
            "  THEN i.variance_base / CASE WHEN i.unit='шт' THEN 1 ELSE COALESCE(i.volume, 0) * 1000 END "
            "       * COALESCE(i.price, 0) ELSE 0 END) "
            "  FROM bc_recount_items i WHERE i.recount_id=r.id), 0) AS shortage_value, "
            "COALESCE((SELECT SUM(CASE WHEN i.variance_base > 0 "
            "  THEN i.variance_base / CASE WHEN i.unit='шт' THEN 1 ELSE COALESCE(i.volume, 0) * 1000 END "
            "       * COALESCE(i.price, 0) ELSE 0 END) "
            "  FROM bc_recount_items i WHERE i.recount_id=r.id), 0) AS surplus_value "
            "FROM bc_recounts r "
            "ORDER BY COALESCE(r.completed_at, r.created_at) DESC, r.id DESC "
            "LIMIT %s", (limit,)).fetchall()
    return {"recounts": [_recount_list_row(row) for row in rows]}


@router.get("/admin/recounts/{recount_id}")
def get_recount(recount_id: int, _=Depends(verify_bar_user)):
    with get_db() as conn:
        return _recount_detail(conn, recount_id)


@router.post("/admin/recounts")
def start_recount(_=Depends(verify_bar_user)):
    """Начинает черновик. Если он уже есть — возвращает его, а не плодит второй."""
    with get_db() as conn:
        existing = conn.execute(
            "SELECT id FROM bc_recounts WHERE status='draft' LIMIT 1").fetchone()
        if existing is not None:
            return _recount_detail(conn, existing["id"])
        products = conn.execute("SELECT COUNT(*) AS n FROM bc_products").fetchone()["n"]
        if not products:
            raise HTTPException(400, detail="Сначала добавьте продукты")
        row = conn.execute(
            "INSERT INTO bc_recounts (status) VALUES ('draft') RETURNING id").fetchone()
        # Ожидаемое фиксируем на момент старта: приходы после старта не должны
        # задним числом менять базу расхождения.
        conn.execute(
            "INSERT INTO bc_recount_items (recount_id, product_id, name, unit, "
            "volume, price, expected_base) "
            "SELECT %s, p.id, p.name, p.unit, p.volume, p.price, "
            "COALESCE((SELECT SUM(m.qty_base) FROM bc_stock_moves m "
            "          WHERE m.product_id = p.id), 0) "
            "FROM bc_products p WHERE p.is_semi=FALSE", (row["id"],))
        conn.commit()
        return _recount_detail(conn, row["id"])


@router.put("/admin/recounts/{recount_id}/items")
def save_recount_items(recount_id: int, data: RecountItemsIn,
                       _=Depends(verify_bar_user)):
    with get_db() as conn:
        row = _recount_row(conn, recount_id)
        if row["status"] != "draft":
            raise HTTPException(409, detail="Переучёт уже проведён")
        _apply_recount_items(conn, recount_id, data.items)
        conn.commit()
        return _recount_detail(conn, recount_id)


@router.post("/admin/recounts/{recount_id}/complete")
def complete_recount(recount_id: int, data: RecountCompleteIn,
                     _=Depends(verify_bar_user)):
    with get_db() as conn:
        row = _recount_row(conn, recount_id)
        if row["status"] != "draft":
            raise HTTPException(409, detail="Переучёт уже проведён")
        _apply_recount_items(conn, recount_id, data.items)
        items = _recount_items(conn, recount_id)
        counted = [item for item in items if item["actual_base"] is not None]
        if not counted:
            raise HTTPException(400, detail="Посчитайте хотя бы одну позицию")
        revenue = None
        if data.revenue is not None:
            revenue = round(float(data.revenue), 2)
            if not math.isfinite(revenue) or revenue < 0:
                raise HTTPException(400, detail="Выручка не может быть отрицательной")
        previous = conn.execute(
            "SELECT counted_at FROM bc_recounts WHERE status='completed' AND id<>%s "
            "ORDER BY completed_at DESC LIMIT 1", (recount_id,)).fetchone()
        # Как в bar.*: приход периода — с НДС, границы [день прошлого
        # переучёта, сегодня). Сегодняшние ТТН попадут в следующий период.
        query = ("SELECT COALESCE(SUM(total_gross), 0) AS total FROM bc_deliveries "
                 "WHERE doc_date < CURRENT_DATE")
        params = []
        if previous is not None and previous["counted_at"] is not None:
            query += " AND doc_date >= %s"
            params.append(previous["counted_at"].date())
        purchases = round(float(conn.execute(query, tuple(params)).fetchone()["total"]), 2)
        conn.execute(
            "UPDATE bc_recounts SET status='completed', note=%s, revenue=%s, "
            "purchases=%s, counted_at=NOW(), completed_at=NOW() WHERE id=%s",
            (_clean(data.note, 300) or row["note"], revenue, purchases, recount_id))
        for item in counted:
            delta = round(item["actual_base"] - item["expected_base"], 3)
            conn.execute(
                "UPDATE bc_recount_items SET variance_base=%s WHERE id=%s",
                (delta, item["id"]))
            # Нулевую разницу не пишем: журнал движений должен быть коротким.
            if abs(delta) > 1e-9:
                conn.execute(
                    "INSERT INTO bc_stock_moves (product_id, qty_base, kind, "
                    "recount_id, note) VALUES (%s,%s,'recount',%s,%s)",
                    (item["product_id"], delta, recount_id,
                     f"Переучёт #{recount_id}"))
        conn.commit()
        return _recount_detail(conn, recount_id)


@router.delete("/admin/recounts/{recount_id}")
def delete_recount(recount_id: int, _=Depends(verify_bar_user)):
    with get_db() as conn:
        row = _recount_row(conn, recount_id)
        if row["status"] != "draft":
            raise HTTPException(409, detail="Проведённый переучёт нельзя удалить")
        conn.execute("DELETE FROM bc_recounts WHERE id=%s", (recount_id,))
        conn.commit()
    return {"ok": True}


# ------------------------------------------------------------------- магазин


SHOP_EXPENSE_CATEGORIES = ("Хозтовары", "Продукты", "Прочее")


def _monday(value: str = "") -> date:
    day = _parse_doc_date(value) if value else date.today()
    return day - timedelta(days=day.weekday())


def _shop_items(conn, purchase_id: int) -> list:
    rows = conn.execute(
        "SELECT * FROM bc_shop_items WHERE purchase_id=%s ORDER BY sort, id",
        (purchase_id,)).fetchall()
    items = []
    for row in rows:
        item = dict(row)
        item["qty"] = float(item["qty"] or 0)
        item["price"] = float(item["price"] or 0)
        item["total"] = float(item["total"] or 0)
        items.append(item)
    return items


def _shop_detail(conn, purchase_id: int) -> dict:
    row = conn.execute(
        "SELECT * FROM bc_shop_purchases WHERE id=%s", (purchase_id,)).fetchone()
    if row is None:
        raise HTTPException(404, detail="Покупка не найдена")
    data = dict(row)
    data["purchase_date"] = data["purchase_date"].isoformat()
    data["total"] = float(data["total"] or 0)
    data["created_at"] = data["created_at"].isoformat() if data["created_at"] else ""
    data["items"] = _shop_items(conn, purchase_id)
    return data


@router.get("/admin/shop")
def shop_summary(week: str = Query(""), _=Depends(verify_bar_user)):
    start = _monday(week)
    end = start + timedelta(days=6)
    with get_db() as conn:
        rows = conn.execute(
            "SELECT * FROM bc_shop_purchases "
            "WHERE purchase_date >= %s AND purchase_date <= %s "
            "ORDER BY purchase_date DESC, id DESC", (start, end)).fetchall()
        purchases = [_shop_detail(conn, row["id"]) for row in rows]
        supply = float(conn.execute(
            "SELECT COALESCE(SUM(total_gross), 0) AS total FROM bc_deliveries "
            "WHERE doc_date >= %s AND doc_date <= %s",
            (start, end)).fetchone()["total"] or 0)
    store_total = round(sum(purchase["total"] for purchase in purchases), 2)
    return {
        "week_start": start.isoformat(),
        "week_end": end.isoformat(),
        "store_total": store_total,
        "supply_total": round(supply, 2),
        "spent": round(store_total + supply, 2),
        "purchases": purchases,
    }


@router.post("/admin/shop")
def create_shop_purchase(data: ShopIn, _=Depends(verify_bar_user)):
    day = _parse_doc_date(data.date)
    if not data.items:
        raise HTTPException(400, detail="Добавьте хотя бы одну строку")
    with get_db() as conn:
        prepared = []
        for index, item in enumerate(data.items, start=1):
            qty = round(float(item.qty or 0), 3)
            price = round(float(item.price or 0), 2)
            if qty <= 0:
                raise HTTPException(400, detail=f"Строка {index}: количество должно быть больше нуля")
            if price < 0:
                raise HTTPException(400, detail=f"Строка {index}: цена не может быть отрицательной")
            product = None
            if item.product_id:
                product = _product(conn, item.product_id)
                if product["is_semi"]:
                    raise HTTPException(
                        400, detail=f"«{product['name']}» — полуфабрикат, его не покупают")
            is_stock = bool(item.is_stock)
            if is_stock and product is None:
                raise HTTPException(400, detail=f"Строка {index}: выберите продукт для склада")
            name = (product["name"] if product else _clean(item.name, 160))
            if not name:
                raise HTTPException(400, detail=f"Строка {index}: укажите название")
            if product is not None and is_stock:
                unit = "шт" if product["unit"] == "шт" else "уп."
            else:
                unit = product["unit"] if product else (_clean(item.unit, 10) or "шт")
            prepared.append({
                "product": product,
                "name": name,
                "qty": qty,
                "unit": unit,
                "price": price,
                "total": round(qty * price, 2),
                "is_stock": is_stock,
                "expense_category": (item.expense_category
                                     if item.expense_category in SHOP_EXPENSE_CATEGORIES
                                     else "Прочее"),
            })
        total = round(sum(item["total"] for item in prepared), 2)
        row = conn.execute(
            "INSERT INTO bc_shop_purchases (purchase_date, store, note, total) "
            "VALUES (%s,%s,%s,%s) RETURNING id",
            (day, _clean(data.store, 80), _clean(data.note, 300), total)).fetchone()
        purchase_id = int(row["id"])
        for sort, item in enumerate(prepared):
            product = item["product"]
            conn.execute(
                "INSERT INTO bc_shop_items (purchase_id, product_id, name, qty, unit, "
                "price, total, is_stock, expense_category, sort) "
                "VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)",
                (purchase_id, product["id"] if product else None, item["name"],
                 item["qty"], item["unit"], item["price"], item["total"],
                 item["is_stock"], item["expense_category"], sort))
            if item["is_stock"] and product is not None:
                qty_base = (item["qty"] if item["unit"] == "шт"
                            else item["qty"] * float(product["volume"] or 0) * 1000)
                if item["unit"] != "шт" and not product["volume"]:
                    raise HTTPException(
                        400, detail=f"У продукта «{product['name']}» не задан объём упаковки")
                conn.execute(
                    "INSERT INTO bc_stock_moves (product_id, qty_base, kind, shop_id, note) "
                    "VALUES (%s,%s,'shop',%s,%s)",
                    (product["id"], round(qty_base, 3), purchase_id,
                     f"Магазин: {data.store}".strip()))
        detail = _shop_detail(conn, purchase_id)
        conn.commit()
    return detail


@router.delete("/admin/shop/{purchase_id}")
def delete_shop_purchase(purchase_id: int, _=Depends(verify_bar_user)):
    with get_db() as conn:
        row = conn.execute(
            "SELECT id, created_at FROM bc_shop_purchases WHERE id=%s",
            (purchase_id,)).fetchone()
        if row is None:
            raise HTTPException(404, detail="Покупка не найдена")
        locked = conn.execute(
            "SELECT id, status FROM bc_recounts WHERE created_at > %s "
            "ORDER BY created_at LIMIT 1", (row["created_at"],)).fetchone()
        if locked is not None:
            if locked["status"] == "draft":
                raise HTTPException(
                    409, detail="Покупка попала в черновик переучёта — сначала удалите черновик")
            raise HTTPException(
                409, detail="Покупка уже попала в проведённый переучёт — удалить нельзя")
        conn.execute("DELETE FROM bc_shop_purchases WHERE id=%s", (purchase_id,))
        conn.commit()
    return {"ok": True}


# ------------------------------------------------------------ поставщики и цены


@router.get("/admin/prices")
def list_prices(_=Depends(verify_bar_admin)):
    """Последняя и предыдущая закупочная цена по каждому продукту."""
    with get_db() as conn:
        products = conn.execute(
            "SELECT * FROM bc_products WHERE is_semi=FALSE "
            "ORDER BY category, name").fetchall()
        rows = conn.execute(
            "SELECT l.product_id, l.price_net, d.doc_date, d.supplier, d.id AS delivery_id "
            "FROM bc_delivery_lines l JOIN bc_deliveries d ON d.id = l.delivery_id "
            "ORDER BY l.product_id, d.doc_date DESC, d.id DESC, l.id DESC").fetchall()
    last, previous = {}, {}
    for row in rows:
        pid = row["product_id"]
        price = float(row["price_net"] or 0)
        if pid not in last:
            last[pid] = {**dict(row), "price": price}
        elif pid not in previous and price != last[pid]["price"]:
            previous[pid] = {**dict(row), "price": price}
    items = []
    for product in products:
        pid = product["id"]
        current = last.get(pid)
        prev = previous.get(pid)
        last_price = current["price"] if current else None
        prev_price = prev["price"] if prev else None
        change = (round((last_price - prev_price) / prev_price * 100, 1)
                  if last_price is not None and prev_price else None)
        items.append({
            **_product_dict(product),
            "last_price": last_price,
            "prev_price": prev_price,
            "change_pct": change,
            "last_date": current["doc_date"].isoformat() if current else "",
            "last_supplier": current["supplier"] if current else "",
        })
    suppliers = sorted({row["supplier"] for row in rows if row["supplier"]})
    return {"items": items, "suppliers": suppliers}


# ------------------------------------------------------------------ финансы


@router.get("/admin/finance")
def get_finance(month: str = Query(""), _=Depends(verify_bar_admin)):
    start = _parse_month(month) if month else date.today().replace(day=1)
    end = date(start.year + (1 if start.month == 12 else 0),
              1 if start.month == 12 else start.month + 1, 1)
    with get_db() as conn:
        manual = conn.execute(
            "SELECT * FROM bc_revenue WHERE month=%s", (start,)).fetchone()
        recount_revenue = float(conn.execute(
            "SELECT COALESCE(SUM(revenue), 0) AS total FROM bc_recounts "
            "WHERE status='completed' AND counted_at >= %s AND counted_at < %s",
            (start, end)).fetchone()["total"] or 0)
        purchases = float(conn.execute(
            "SELECT COALESCE(SUM(total_gross), 0) AS total FROM bc_deliveries "
            "WHERE doc_date >= %s AND doc_date < %s",
            (start, end)).fetchone()["total"] or 0)
        shop_total = float(conn.execute(
            "SELECT COALESCE(SUM(total), 0) AS total FROM bc_shop_purchases "
            "WHERE purchase_date >= %s AND purchase_date < %s",
            (start, end)).fetchone()["total"] or 0)
        rows = conn.execute(
            "SELECT * FROM bc_expenses WHERE expense_date >= %s AND expense_date < %s "
            "ORDER BY expense_date DESC, id DESC", (start, end)).fetchall()
    expenses = [{
        "id": row["id"],
        "date": row["expense_date"].isoformat(),
        "category": row["category"],
        "amount": float(row["amount"] or 0),
        "note": row["note"],
    } for row in rows]
    expenses_total = round(sum(item["amount"] for item in expenses), 2)
    revenue = float(manual["amount"]) if manual is not None else recount_revenue
    revenue = round(revenue, 2)
    purchases = round(purchases, 2)
    return {
        "month": start.isoformat()[:7],
        "revenue": revenue,
        "revenue_source": "manual" if manual is not None else "recounts",
        "revenue_note": manual["note"] if manual is not None else "",
        "purchases": purchases,
        "shop_total": round(shop_total, 2),
        "expenses": expenses,
        "expenses_total": expenses_total,
        "profit": round(revenue - purchases - shop_total - expenses_total, 2),
    }


@router.put("/admin/finance/revenue")
def save_revenue(data: RevenueIn, _=Depends(verify_bar_admin)):
    start = _parse_month(data.month)
    amount = round(float(data.amount or 0), 2)
    if not math.isfinite(amount) or amount < 0:
        raise HTTPException(400, detail="Выручка не может быть отрицательной")
    with get_db() as conn:
        conn.execute(
            "INSERT INTO bc_revenue (month, amount, note) VALUES (%s,%s,%s) "
            "ON CONFLICT (month) DO UPDATE SET amount=EXCLUDED.amount, "
            "note=EXCLUDED.note, updated_at=NOW()",
            (start, amount, _clean(data.note, 300)))
        conn.commit()
    return {"ok": True}


@router.post("/admin/expenses")
def create_expense(data: ExpenseIn, _=Depends(verify_bar_admin)):
    amount = round(float(data.amount or 0), 2)
    if not math.isfinite(amount) or amount < 0:
        raise HTTPException(400, detail="Сумма расхода не может быть отрицательной")
    with get_db() as conn:
        row = conn.execute(
            "INSERT INTO bc_expenses (expense_date, category, amount, note) "
            "VALUES (%s,%s,%s,%s) RETURNING *",
            (_parse_doc_date(data.date), _clean(data.category, 80), amount,
             _clean(data.note, 300))).fetchone()
        conn.commit()
    return {
        "id": row["id"], "date": row["expense_date"].isoformat(),
        "category": row["category"], "amount": float(row["amount"]),
        "note": row["note"],
    }


@router.delete("/admin/expenses/{expense_id}")
def delete_expense(expense_id: int, _=Depends(verify_bar_admin)):
    with get_db() as conn:
        row = conn.execute(
            "SELECT id FROM bc_expenses WHERE id=%s", (expense_id,)).fetchone()
        if row is None:
            raise HTTPException(404, detail="Расход не найден")
        conn.execute("DELETE FROM bc_expenses WHERE id=%s", (expense_id,))
        conn.commit()
    return {"ok": True}


# -------------------------------------------------------------------- состав


@router.get("/admin/items/{item_id}/recipe")
def get_recipe(item_id: int, _=Depends(verify_bar_user)):
    with get_db() as conn:
        _item(conn, item_id)
        recipe = _recipe(conn, item_id)
    return {"lines": recipe, "cost": round(sum(r["cost"] for r in recipe), 3)}


@router.put("/admin/items/{item_id}/recipe")
def save_recipe(item_id: int, data: RecipeIn, _=Depends(verify_bar_user)):
    merged = {}
    for line in data.lines:
        if line.qty is None or line.qty <= 0:
            continue
        merged[line.product_id] = merged.get(line.product_id, 0.0) + float(line.qty)
    with get_db() as conn:
        _item(conn, item_id)
        products = {p["id"]: dict(p) for p in conn.execute(
            "SELECT * FROM bc_products").fetchall()}
        for product_id in merged:
            if product_id not in products:
                raise HTTPException(404, detail=f"Продукт {product_id} не найден")
        conn.execute("DELETE FROM bc_recipe_lines WHERE item_id=%s", (item_id,))
        for sort, (product_id, qty) in enumerate(merged.items()):
            conn.execute(
                "INSERT INTO bc_recipe_lines (item_id, product_id, qty, sort) "
                "VALUES (%s,%s,%s,%s)", (item_id, product_id, qty, sort))
        conn.commit()
        recipe = _recipe(conn, item_id)
    cost = round(sum(r["cost"] for r in recipe), 3)
    return {"ok": True, "lines": recipe, "cost": cost}
