"""Токены BarChecker: подпись, роль и срок жизни.

Это единственный барьер между гостем и себестоимостью, поэтому проверяем
не только «валидный проходит», но и «чужой/просроченный не проходит».
"""

import os
import sys
import unittest

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, HERE)

from src import auth  # noqa: E402


class TokenTest(unittest.TestCase):
    def setUp(self):
        auth.AUTH_SECRET = "test-secret"

    def test_admin_token_roundtrip(self):
        token = auth.generate_access_token("admin", 7)
        parsed = auth.parse_access_token(token)
        self.assertEqual(parsed, {"id": 7, "role": "admin"})

    def test_bar_token_roundtrip(self):
        token = auth.generate_access_token("bar", 3)
        parsed = auth.parse_access_token(token)
        self.assertEqual(parsed, {"id": 3, "role": "bar"})

    def test_tampered_token_rejected(self):
        token = auth.generate_access_token("admin", 1)
        self.assertIsNone(auth.parse_access_token(token[:-1] + "0"))

    def test_expired_token_rejected(self):
        token = auth._sign("admin:1:1")  # срок истёк в 1970-м
        self.assertIsNone(auth.parse_access_token(token))

    def test_unknown_role_rejected(self):
        token = auth._sign("root:1:9999999999")
        self.assertIsNone(auth.parse_access_token(token))


if __name__ == "__main__":
    unittest.main()
