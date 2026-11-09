"""Приходы BarChecker: арифметика НДС и перевод упаковок в базовые единицы.

Проверяем именно то, где ошибка дороже всего: цена с НДС попадает в счёт,
а количество — в остаток. Если перепутать литры и миллилитры, склад
разойдётся в тысячу раз, и это заметят только на переучёте.
"""

import os
import sys
import unittest
from datetime import date

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, HERE)

from fastapi import HTTPException  # noqa: E402

from src.routes.barchecker import (  # noqa: E402
    _base_qty, _gross_price, _item_output, _parse_doc_date, _stock_row,
    _variance_value,
)


class DeliveryMathTest(unittest.TestCase):
    def test_gross_price_adds_vat(self):
        self.assertEqual(_gross_price(10, 20), 12.0)
        self.assertEqual(_gross_price(50, 0), 50.0)
        self.assertEqual(_gross_price(9.99, 20), 11.99)

    def test_negative_vat_is_ignored(self):
        self.assertEqual(_gross_price(10, -5), 10.0)

    def test_liters_become_milliliters(self):
        # 2 бутылки по 0,7 л — это 1400 мл на складе.
        self.assertEqual(_base_qty(2, "л", 0.7), 1400.0)

    def test_kilograms_become_grams(self):
        self.assertEqual(_base_qty(1.5, "кг", 1), 1500.0)

    def test_pieces_stay_pieces(self):
        self.assertEqual(_base_qty(5, "шт", None), 5.0)

    def test_doc_date_parsed(self):
        self.assertEqual(_parse_doc_date("2026-11-08"), date(2026, 11, 8))

    def test_item_output_ml(self):
        self.assertEqual(_item_output("100"), "100 мл")
        self.assertEqual(_item_output("100 мл"), "100 мл")
        self.assertEqual(_item_output("0,75 л"), "750 мл")
        self.assertEqual(_item_output("60 г"), "60 г")
        with self.assertRaises(HTTPException):
            _item_output("")
        with self.assertRaises(HTTPException):
            _item_output("бокал")

    def test_bad_doc_date_rejected(self):
        with self.assertRaises(HTTPException) as ctx:
            _parse_doc_date("08.11.2026")
        self.assertEqual(ctx.exception.status_code, 400)

    def test_variance_value_liters(self):
        # Цена 10 BYN за упаковку 0,7 л: недостача 500 мл — это 7,14 BYN.
        self.assertEqual(_variance_value("л", -500, 10, 0.7), -7.14)
        self.assertEqual(_variance_value("кг", 250, 8, 1), 2.0)
        self.assertEqual(_variance_value("л", -500, 10, None), 0.0)

    def test_variance_value_pieces(self):
        self.assertEqual(_variance_value("шт", 3, 2, None), 6.0)

    def test_stock_row_liters_and_pieces(self):
        liters = _stock_row({
            "id": 1, "name": "Джин", "category": "Джин", "volume": 0.7,
            "unit": "л", "price": 10, "supplier": "", "stock_base": 1400,
        })
        self.assertEqual(liters["stock_display"], 1.4)
        # 1,4 л = две упаковки по 0,7 л → 20 BYN.
        self.assertEqual(liters["stock_value"], 20.0)

        pieces = _stock_row({
            "id": 2, "name": "Банка", "category": "Прочее", "volume": None,
            "unit": "шт", "price": 2, "supplier": "", "stock_base": 5,
        })
        self.assertEqual(pieces["stock_display"], 5)
        self.assertEqual(pieces["stock_value"], 10.0)


if __name__ == "__main__":
    unittest.main()
