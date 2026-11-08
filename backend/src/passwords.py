"""Хеширование паролей пользователей порталов.

Свой формат хранения на scrypt из stdlib, а не bcrypt/passlib: зависимости закреплены
(requirements.txt), на сервере 4 ГБ, и лишний пакет — лишняя точка отказа. scrypt с
n=2^14, r=8 требует ~16 МБ на проверку — приемлемо для двух-трёх входов в смену.

Формат строки: ``scrypt$n$r$p$salt_hex$hash_hex``. Параметры лежат в самой строке,
поэтому их можно поднять в будущем, не ломая уже сохранённые хеши.
"""

import hashlib
import hmac
import os

_N, _R, _P, _DKLEN = 2 ** 14, 8, 1, 32


def hash_password(password: str) -> str:
    salt = os.urandom(16)
    digest = hashlib.scrypt(password.encode(), salt=salt, n=_N, r=_R, p=_P, dklen=_DKLEN)
    return f"scrypt${_N}${_R}${_P}${salt.hex()}${digest.hex()}"


def verify_password(password: str, stored: str) -> bool:
    """Сверка пароля с хешем. Любая порча строки — это «не подошёл», а не 500."""
    if not password or not stored:
        return False
    try:
        algo, n, r, p, salt_hex, hash_hex = stored.split("$")
        if algo != "scrypt":
            return False
        salt, expected = bytes.fromhex(salt_hex), bytes.fromhex(hash_hex)
        digest = hashlib.scrypt(
            password.encode(), salt=salt, n=int(n), r=int(r), p=int(p), dklen=len(expected)
        )
    except (ValueError, TypeError):
        return False
    return hmac.compare_digest(digest, expected)
