"""Распознавание сканов: ТТН и кассовые чеки.

Модель читает страницу, мы нормализуем числа/даты и отдаём предпросмотр.
Ничего не пишем в БД: применение — отдельный шаг, который делает человек.
"""

import base64
import io
import json
import re
import urllib.error
import urllib.request
from datetime import datetime

from .config import (
    TTN_OCR_API_KEY, TTN_OCR_DPI, TTN_OCR_JPEG_QUALITY, TTN_OCR_MODEL,
    TTN_OCR_TIMEOUT, TTN_OCR_URL,
)

VAT = 1.2


class TtnError(Exception):
    """Ошибка распознавания, которую можно показать пользователю."""


OCR_PROMPT = """Это скан товарно-транспортной (ТТН) или товарной накладной.
Верни ТОЛЬКО JSON, без пояснений и без markdown-обёртки:
{
  "documents": [
    {
      "doc_number": "номер накладной или null",
      "doc_date": "ДД.ММ.ГГГГ или null",
      "supplier": "поставщик как напечатан или null",
      "lines": [
        {"name": "наименование как напечатано", "volume": 0.7, "unit": "л",
         "qty": 1, "price_net": 88.94, "sum_net": 88.94,
         "price_gross": 106.73, "sum_gross": 106.73}
      ],
      "totals": {"qty": 9, "sum_net": 514.20, "sum_gross": 617.03}
    }
  ]
}

Правила:
- В lines — только строки таблицы с наименованием и ценой. Шапку, реквизиты,
  подписи, «Итого» и пустые строки в lines не включай.
- volume — объём или вес ОДНОЙ единицы: «0,7 л» → 0.7, «500 мл» → 0.5,
  «1 кг» → 1, «60 г» → 0.06. unit — "л" или "кг".
- qty — количество в штуках (бутылках, банках, упаковках).
- price_net / sum_net — цена и стоимость строки БЕЗ НДС, price_gross / sum_gross —
  с НДС, если напечатаны. Числа — числом, без пробелов и знаков валюты.
- Если поля нет — null. Если на странице несколько накладных — каждый документ
  отдельным элементом documents.
- Не выдумывай позиции: лучше пропустить, чем придумать строку."""


RECEIPT_PROMPT = """Это фото кассового чека или накладной на продуктовые/хозяйственные закупки.
Верни ТОЛЬКО JSON, без пояснений и markdown:
{
  "store": "название магазина или поставщика",
  "date": "ДД.ММ.ГГГГ",
  "lines": [
    {"name": "название товара как напечатано", "qty": 1, "price": 4.25,
     "sum": 4.25, "unit": "шт"}
  ],
  "total": 25.30
}

Правила:
- только товарные строки; скидки, сдача, бонусы, «итого», НДС, карты — не включай;
- qty — количество (если не указано — 1); price — цена за единицу; sum — сумма строки;
- если товар весовой и указан вес — qty = вес, price = цена за кг;
- name — как напечатано, можно сократить до названия товара;
- числа — числом, без пробелов и знаков валюты; если поля нет — null."""


def ocr_available() -> bool:
    return bool(TTN_OCR_API_KEY)


def _session_id(token: str) -> str:
    return f"barchecker-ocr-{token}"


def render_pages(data: bytes, dpi: int | None = None,
                 max_width: int = 1900) -> list[str]:
    """PDF или фото → JPEG-страницы в base64."""
    dpi = dpi or TTN_OCR_DPI
    if data[:4] != b"%PDF":
        return [_normalize_photo(data, max_width=max_width)]
    try:
        import pymupdf
    except ImportError as e:  # pragma: no cover
        raise TtnError("На сервере не установлен pymupdf — сканы недоступны") from e
    try:
        doc = pymupdf.open(stream=data, filetype="pdf")
    except Exception as e:
        raise TtnError(f"Не удалось открыть файл: {e}") from e
    try:
        if len(doc) == 0:
            raise TtnError("В файле нет страниц")
        if len(doc) > 5:
            raise TtnError(f"В файле {len(doc)} страниц — разберите его по частям")
        pages = []
        for page in doc:
            pix = page.get_pixmap(dpi=dpi)
            if pix.width > max_width:
                scale = max_width / pix.width
                pix = page.get_pixmap(dpi=int(dpi * scale))
            jpeg = pix.tobytes("jpeg", jpg_quality=TTN_OCR_JPEG_QUALITY)
            pages.append(base64.b64encode(jpeg).decode("ascii"))
        return pages
    finally:
        doc.close()


def _normalize_photo(data: bytes, max_width: int = 1900) -> str:
    from PIL import Image, ImageOps
    try:
        img = Image.open(io.BytesIO(data))
        img = ImageOps.exif_transpose(img)
        if img.mode != "RGB":
            img = img.convert("RGB")
        if img.width > max_width:
            height = max(1, int(img.height * max_width / img.width))
            img = img.resize((max_width, height), Image.LANCZOS)
        buf = io.BytesIO()
        img.save(buf, "JPEG", quality=TTN_OCR_JPEG_QUALITY, optimize=True)
    except Exception as e:
        raise TtnError(f"Не удалось открыть фото: {e}") from e
    return base64.b64encode(buf.getvalue()).decode("ascii")


def _post_ocr(prompt: str, jpeg_b64: str, token: str, max_tokens: int) -> dict:
    """Один запрос к vision-модели. Поддерживает OpenAI- и Anthropic-формат."""
    if not TTN_OCR_API_KEY:
        raise TtnError(
            "Не задан ключ распознавания (TTN_OCR_API_KEY) — добавьте его в app.env")
    if "/anthropic/" in TTN_OCR_URL:
        payload = {
            "model": TTN_OCR_MODEL,
            "max_tokens": max_tokens,
            "messages": [{
                "role": "user",
                "content": [
                    {"type": "image",
                     "source": {"type": "base64", "media_type": "image/jpeg",
                                "data": jpeg_b64}},
                    {"type": "text", "text": prompt},
                ],
            }],
        }
        headers = {
            "Content-Type": "application/json",
            "x-api-key": TTN_OCR_API_KEY,
            "Authorization": f"Bearer {TTN_OCR_API_KEY}",
            "anthropic-version": "2023-06-01",
        }
    else:
        payload = {
            "model": TTN_OCR_MODEL,
            "max_tokens": max_tokens,
            "messages": [{
                "role": "user",
                "content": [
                    {"type": "text", "text": prompt},
                    {"type": "image_url",
                     "image_url": {"url": f"data:image/jpeg;base64,{jpeg_b64}"}},
                ],
            }],
        }
        headers = {
            "Content-Type": "application/json",
            "Authorization": f"Bearer {TTN_OCR_API_KEY}",
        }
    headers["x-opencode-session"] = _session_id(token)
    headers["User-Agent"] = "barchecker/0.1 (ocr)"
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(TTN_OCR_URL, data=body, method="POST", headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=TTN_OCR_TIMEOUT) as resp:
            return json.loads(resp.read())
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", "ignore")[:400]
        if e.code == 403 and "country" in raw.lower():
            raise TtnError(
                "Модель недоступна из этого региона (403). Проверьте TTN_OCR_MODEL."
            ) from e
        if e.code == 401:
            raise TtnError("Ключ распознавания не принят (401) — проверьте TTN_OCR_API_KEY") from e
        if e.code == 402:
            raise TtnError("Закончились средства на распознавание (402)") from e
        raise TtnError(f"Сервис распознавания ответил {e.code}: {raw}") from e
    except urllib.error.URLError as e:
        raise TtnError(f"Сервис распознавания недоступен: {e.reason}") from e
    except ValueError as e:
        raise TtnError("Сервис распознавания вернул не JSON") from e


def _response_text(response: dict) -> str:
    if "choices" in response:
        message = (response.get("choices") or [{}])[0].get("message") or {}
        content = message.get("content")
        if isinstance(content, str):
            return content
        return "".join(part.get("text", "") for part in content or [])
    return "".join(part.get("text", "") for part in response.get("content", []))


def _json_from_text(text: str) -> dict:
    text = (text or "").strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*", "", text)
        text = re.sub(r"\s*```$", "", text)
    start, end = text.find("{"), text.rfind("}")
    if start < 0 or end <= start:
        raise TtnError("Модель вернула ответ без JSON — попробуйте ещё раз")
    try:
        return json.loads(text[start:end + 1])
    except ValueError as e:
        raise TtnError(f"Не удалось разобрать JSON модели: {e}") from e


def _num(value):
    """Число из ответа модели: числа, «1 234,56», «1.234,56», пустые значения."""
    if isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        return float(value)
    if value is None:
        return None
    s = str(value).strip().replace("\u00a0", "").replace(" ", "")
    if not s or s in {"-", "—", "–", "null", "none"}:
        return None
    s = re.sub(r"(?i)(byn|руб\.?|р\.|шт\.?)$", "", s)
    has_comma, has_dot = "," in s, "." in s
    if has_comma and has_dot:
        if s.rfind(",") > s.rfind("."):
            s = s.replace(".", "").replace(",", ".")
        else:
            s = s.replace(",", "")
    else:
        s = s.replace(",", ".")
    s = re.sub(r"[^0-9.\-]", "", s)
    if s.count(".") > 1:
        head, *tail = s.split(".")
        s = head + "." + "".join(tail)
    try:
        return float(s)
    except ValueError:
        return None


def _date(value) -> str:
    if not value:
        return ""
    s = str(value).strip()
    for fmt in ("%d.%m.%Y", "%Y-%m-%d", "%d.%m.%y", "%d/%m/%Y", "%d-%m-%Y"):
        try:
            return datetime.strptime(s, fmt).strftime("%d.%m.%Y")
        except ValueError:
            continue
    return ""


_JUNK_LINE_RE = re.compile(
    r"^(товар\s+согласно\s+приложени|итого\b|всего\b|ндс\b|сумма\s+прописью)",
    re.IGNORECASE)

_VOL_RE = re.compile(
    r"(\d+(?:[.,]\d+)?)\s*(мл|ml|л|l|кг|kg|г|гр)\b", re.IGNORECASE)


def volume_from_name(name: str):
    m = _VOL_RE.search(name or "")
    if not m:
        return None, ""
    value = _num(m.group(1))
    if value is None:
        return None, ""
    unit = m.group(2).lower()
    if unit in ("мл", "ml"):
        return round(value / 1000, 4), "л"
    if unit in ("г", "гр"):
        return round(value / 1000, 4), "л"
    if unit in ("кг", "kg"):
        return value, "кг"
    return value, "л"


def clean_supplier(value, max_len=120):
    """Поставщик без адреса: модель часто тащит в поле всю шапку документа."""
    text = " ".join(str(value or "").split())
    text = re.split(
        r",\s*(?=\d{3,6}\b|г\.\s|ул\.\s|пр\.\s|д\.\s|комн\.\s)", text)[0]
    return text.strip(" ,.;")[:max_len]


def clean_name(n, max_len=90):
    n = n or ""
    n = re.sub(r"^\[\s*[\d\s]{6,}\]\s*", "", n)
    n = re.sub(r"^[\[\(]?\s*\d{6,}\s*[\]\)]?\s*", "", n)
    n = re.sub(r"\s*,?\s*об[ъь][её]м\w*\s*[\d.,]*\s*л\.?", "", n, flags=re.I)
    n = re.sub(r"\s*,?\s*С[тг]\w{0,2}\.?\s*ввоза\b.*$", "", n, flags=re.I)
    n = re.sub(r"\s*,?\s*стран[аы]\s+ввоза\b.*$", "", n, flags=re.I)
    n = re.sub(r"\s*,?\s*стран[аы]\s+происхождения\b.*$", "", n, flags=re.I)
    n = re.sub(
        r",?\s*(БЕЛАРУСЬ|ЛАТВИЯ|ЛИТВА|РОССИЯ|ГРУЗИЯ|УКРАИНА|ИСПАНИЯ|ИТАЛИЯ|"
        r"ФРАНЦИЯ|ГЕРМАНИЯ|МЕКСИКА|КУБА|ВЕЛИКОБРИТАНИЯ|ШОТЛАНДИЯ|США)\b.*$",
        "", n, flags=re.I)
    n = re.sub(r"\s*\d+[.,]?\d*\s*[лl]\s*[×xх*]\s*\d+\s*$", "", n, flags=re.I)
    n = re.sub(r"\s*\d+[.,]?\d*\s*[лl]\.?\s*$", "", n, flags=re.I)
    n = re.sub(r"\s*ш/к\s*\d+.*$", "", n, flags=re.I)
    n = re.sub(r"\s*GTIN\s*\d+.*$", "", n, flags=re.I)
    n = re.sub(r"\s+", " ", n)
    n = n.replace('"', "").replace("[", "").replace("]", "")
    return n.strip(" ,.;:«»\"'")[:max_len].strip(" ,.;:«»\"'")


def normalize_page(parsed: dict, page_no: int, pages_total: int) -> dict:
    docs = parsed.get("documents")
    if not isinstance(docs, list):
        docs = [parsed] if isinstance(parsed, dict) and "lines" in parsed else []
    out = []
    for d in docs:
        if not isinstance(d, dict):
            continue
        lines = []
        for raw in (d.get("lines") or []):
            if not isinstance(raw, dict):
                continue
            name = str(raw.get("name") or "").strip()
            if not name or _JUNK_LINE_RE.match(name):
                continue
            volume = _num(raw.get("volume"))
            unit = str(raw.get("unit") or "").strip().lower()
            if unit not in ("л", "кг"):
                unit = ""
            if volume is None:
                volume, unit = volume_from_name(name)
            if unit not in ("л", "кг"):
                unit = "л"
            price_net = _num(raw.get("price_net"))
            sum_net = _num(raw.get("sum_net"))
            qty = _num(raw.get("qty"))
            price_gross = _num(raw.get("price_gross"))
            sum_gross = _num(raw.get("sum_gross"))
            if price_net is not None and price_gross is None:
                price_gross = round(price_net * VAT, 2)
            if sum_net is None and price_net is not None and qty is not None:
                sum_net = round(price_net * qty, 2)
            lines.append({
                "raw_name": name,
                "volume": volume,
                "unit": unit,
                "qty": qty,
                "price_net": price_net,
                "sum_net": sum_net,
                "price_gross": price_gross,
                "sum_gross": sum_gross,
            })
        totals = d.get("totals") or {}
        out.append({
            "page": page_no,
            "pages_total": pages_total,
            "doc_number": str(d.get("doc_number") or "").strip(),
            "doc_date": _date(d.get("doc_date")),
            "supplier": str(d.get("supplier") or "").strip(),
            "lines": lines,
            "totals": {
                "qty": _num(totals.get("qty")),
                "sum_net": _num(totals.get("sum_net")),
                "sum_gross": _num(totals.get("sum_gross")),
            },
        })
    if not out:
        raise TtnError(f"Страница {page_no}: модель не нашла таблицу накладной")
    return {"page": page_no, "documents": out}


def _supplier_like(a: str, b: str) -> bool:
    from rapidfuzz import fuzz
    if not a or not b:
        return True
    return fuzz.token_set_ratio(clean_name(a), clean_name(b)) >= 80


def doc_number_key(number: str) -> str:
    digits = re.sub(r"\D", "", number or "")
    return digits or clean_name(number)


def merge_documents(page_results: list) -> dict:
    merged = []
    for pr in page_results:
        for doc in pr["documents"]:
            target = None
            if doc["doc_number"]:
                key = doc_number_key(doc["doc_number"])
                target = next(
                    (m for m in merged
                     if m["doc_number"] and doc_number_key(m["doc_number"]) == key),
                    None)
            if target is None and merged:
                last = merged[-1]
                adjacent = bool(last["pages"]) and max(last["pages"]) == doc["page"] - 1
                if adjacent:
                    if not doc["supplier"]:
                        target = last
                    elif not doc["doc_number"] and _supplier_like(
                            last["supplier"], doc["supplier"]):
                        target = last
            if target is None:
                target = {
                    "doc_number": doc["doc_number"],
                    "doc_date": doc["doc_date"],
                    "supplier": doc["supplier"],
                    "pages": [],
                    "lines": [],
                    "totals": {"qty": None, "sum_net": None, "sum_gross": None},
                }
                merged.append(target)
            for field in ("doc_number", "doc_date", "supplier"):
                if not target[field] and doc[field]:
                    target[field] = doc[field]
            if doc["page"] not in target["pages"]:
                target["pages"].append(doc["page"])
            for line in doc["lines"]:
                target["lines"].append(dict(line, page=doc["page"]))
            for field, value in doc["totals"].items():
                if value is not None:
                    target["totals"][field] = value
    for doc in merged:
        doc["pages"].sort()
    return {"documents": merged}


def ocr_page(jpeg_b64: str, token: str, page_no: int, pages_total: int) -> dict:
    last = None
    for _attempt in (1, 2):
        try:
            data = _post_ocr(OCR_PROMPT, jpeg_b64, token, 4000)
            return normalize_page(
                _json_from_text(_response_text(data)), page_no, pages_total)
        except TtnError as e:
            last = e
    raise TtnError(f"Страница {page_no}: {last}")


def scan_ttn(data: bytes) -> dict:
    pages = render_pages(data, max_width=1900)
    if len(pages) > 5:
        raise TtnError(f"В файле {len(pages)} страниц — разберите его по частям")
    results = [ocr_page(page, f"ttn-{index}", index, len(pages))
               for index, page in enumerate(pages, start=1)]
    return merge_documents(results)


def scan_receipt(data: bytes) -> dict:
    pages = render_pages(data, dpi=170, max_width=2200)
    if len(pages) > 3:
        raise TtnError("Слишком длинный чек — разбейте его на части")
    store, date_text, total = "", "", None
    raw_lines = []
    for index, jpeg in enumerate(pages, start=1):
        parsed = None
        last_error = None
        for _attempt in (1, 2):
            try:
                response = _post_ocr(RECEIPT_PROMPT, jpeg, f"receipt-{index}", 3000)
                parsed = _json_from_text(_response_text(response))
                break
            except TtnError as e:
                last_error = e
        if parsed is None:
            raise TtnError(str(last_error))
        store = store or str(parsed.get("store") or "").strip()
        date_text = date_text or _date(parsed.get("date"))
        if total is None:
            total = _num(parsed.get("total"))
        for raw in parsed.get("lines") or []:
            if not isinstance(raw, dict):
                continue
            name = str(raw.get("name") or "").strip()
            if not name:
                continue
            qty = _num(raw.get("qty"))
            price = _num(raw.get("price"))
            summ = _num(raw.get("sum"))
            if qty is None or qty <= 0:
                qty = 1.0
            if price is None and summ is not None and qty:
                price = round(summ / qty, 2)
            if price is None:
                continue
            raw_lines.append({
                "raw_name": name,
                "qty": qty,
                "price": round(price, 2),
                "sum": round(summ if summ is not None else qty * price, 2),
                "unit": str(raw.get("unit") or "шт").strip()[:8] or "шт",
            })
    if not raw_lines:
        raise TtnError("На чеке не нашлось товарных строк")
    return {"store": store, "date": date_text, "total": total, "lines": raw_lines}
