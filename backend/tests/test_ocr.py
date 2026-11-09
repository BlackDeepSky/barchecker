"""Разбор ответов OCR: числа, даты, объёмы и склейка страниц.

Без сети: проверяем нормализацию, на которой чаще всего ломаются цены
и количества (запятая, «1 234,56», «500 мл», «Итого» в строках).
"""

import os
import sys
import unittest

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, HERE)

from src import ocr  # noqa: E402


class OcrParsingTest(unittest.TestCase):
    def test_numbers(self):
        self.assertEqual(ocr._num("1 234,56"), 1234.56)
        self.assertEqual(ocr._num("1.234,56"), 1234.56)
        self.assertEqual(ocr._num("88,94 BYN"), 88.94)
        self.assertIsNone(ocr._num("—"))
        self.assertIsNone(ocr._num(True))

    def test_dates(self):
        self.assertEqual(ocr._date("09.11.2026"), "09.11.2026")
        self.assertEqual(ocr._date("2026-11-09"), "09.11.2026")
        self.assertEqual(ocr._date(""), "")

    def test_volume_from_name(self):
        self.assertEqual(ocr.volume_from_name("Джин 0,7 л"), (0.7, "л"))
        self.assertEqual(ocr.volume_from_name("Сок 500 мл"), (0.5, "л"))
        self.assertEqual(ocr.volume_from_name("Сахар 1 кг"), (1.0, "кг"))
        self.assertEqual(ocr.volume_from_name("Салфетки"), (None, ""))

    def test_normalize_page_filters_junk_and_counts_vat(self):
        parsed = {"documents": [{
            "doc_number": "0214256", "doc_date": "28.10.2026",
            "supplier": "ООО НОЯКС",
            "lines": [
                {"name": "Итого", "qty": 1, "price_net": 1},
                {"name": "Джин 0,7 л", "qty": 2, "price_net": 10,
                 "price_gross": 12},
            ],
            "totals": {"qty": 2, "sum_net": 20, "sum_gross": 24},
        }]}
        page = ocr.normalize_page(parsed, 1, 1)
        doc = page["documents"][0]
        self.assertEqual(len(doc["lines"]), 1)
        line = doc["lines"][0]
        self.assertEqual(line["qty"], 2)
        self.assertEqual(line["price_net"], 10)
        self.assertEqual(line["price_gross"], 12)
        self.assertEqual(line["volume"], 0.7)
        self.assertEqual(line["sum_net"], 20)

    def test_merge_pages_without_supplier(self):
        page1 = ocr.normalize_page({"documents": [{
            "doc_number": "ЯС0093634", "doc_date": "01.11.2026",
            "supplier": "Поставщик",
            "lines": [{"name": "Ром", "qty": 1, "price_net": 10}],
        }]}, 1, 2)
        page2 = ocr.normalize_page({"documents": [{
            "doc_number": "", "doc_date": "", "supplier": "",
            "lines": [{"name": "Джин", "qty": 1, "price_net": 20}],
        }]}, 2, 2)
        merged = ocr.merge_documents([page1, page2])
        self.assertEqual(len(merged["documents"]), 1)
        self.assertEqual(len(merged["documents"][0]["lines"]), 2)

    def test_supplier_without_address(self):
        self.assertEqual(
            ocr.clean_supplier('ООО "Корпорация НОЯКС", 220030, г. Минск, ул. Октябрьская'),
            'ООО "Корпорация НОЯКС"')
        self.assertEqual(ocr.clean_supplier('ИП Иванов'), 'ИП Иванов')

    def test_json_from_markdown(self):
        parsed = ocr._json_from_text('```json\n{"lines": []}\n```')
        self.assertEqual(parsed, {"lines": []})


if __name__ == "__main__":
    unittest.main()
