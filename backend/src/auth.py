"""Вход владельца и бармена BarChecker: пароль, подписанный токен, блокировка перебора.

Токен самодостаточен: ``role:user_id:expires`` + HMAC(AUTH_SECRET). Поэтому
рестарт сервиса не выкидывает людей, а смена пароля не рвёт живые сессии.
"""

import hashlib
import hmac
import threading
import time

from fastapi import HTTPException, Request

from .config import AUTH_SECRET, BAR_PASSWORD, BAR_LOGIN, PWA_PASSWORD
from .db import get_db
from .passwords import verify_password

TOKEN_TTL = 30 * 24 * 3600  # 30 дней: бармену не нужно вводить пароль каждую смену

LOCKOUT_ATTEMPTS = 5
LOCKOUT_SECONDS = 15 * 60
# login -> (неудач, до какого времени блокировка, когда видели в последний раз)
_failures: dict[str, tuple[int, float, float]] = {}
_failures_lock = threading.Lock()


def _signing_key() -> str:
    return AUTH_SECRET or PWA_PASSWORD


def _sign(payload: str) -> str:
    sig = hmac.new(_signing_key().encode(), payload.encode(), hashlib.sha256).hexdigest()
    return f"{payload}.{sig}"


def _unsign(token: str) -> list[str] | None:
    if not _signing_key() or not token or "." not in token:
        return None
    payload, sig = token.rsplit(".", 1)
    expected = hmac.new(_signing_key().encode(), payload.encode(), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected, sig):
        return None
    return payload.split(":")


def generate_access_token(role: str, user_id: int) -> str:
    return _sign(f"{role}:{user_id}:{int(time.time()) + TOKEN_TTL}")


def parse_access_token(token: str) -> dict | None:
    parts = _unsign(token)
    if not parts or len(parts) != 3 or parts[0] not in ("admin", "bar"):
        return None
    try:
        user_id, expires_at = int(parts[1]), int(parts[2])
    except ValueError:
        return None
    if expires_at < int(time.time()):
        return None
    return {"id": user_id, "role": parts[0]}


def _prune_failures_locked(now: float) -> None:
    """Чистит словарь, чтобы перебор случайными логинами не растил память."""
    if len(_failures) < 1000:
        return
    stale = [key for key, (_, until, seen) in _failures.items()
             if until < now and seen < now - LOCKOUT_SECONDS]
    for key in stale:
        del _failures[key]
    if len(_failures) >= 10000:
        _failures.clear()


def _register_failure(login: str) -> None:
    now = time.time()
    with _failures_lock:
        _prune_failures_locked(now)
        count, until, _seen = _failures.get(login, (0, 0.0, now))
        if until and until > now:
            return
        count += 1
        _failures[login] = (
            count, now + LOCKOUT_SECONDS if count >= LOCKOUT_ATTEMPTS else 0.0, now)


def _clear_failures(login: str) -> None:
    with _failures_lock:
        _failures.pop(login, None)


def verify_credentials(login: str, password: str) -> dict | None:
    """Проверяет логин/пароль. None — не подошло; 429 — логин временно заблокирован."""
    login = (login or "").strip().lower()
    if not login or not password:
        return None

    with _failures_lock:
        _count, until, _seen = _failures.get(login, (0, 0.0, 0.0))
    if until > time.time():
        minutes = int((until - time.time()) / 60) + 1
        raise HTTPException(
            status_code=429,
            detail=f"Слишком много попыток входа. Подождите {minutes} мин.",
        )

    with get_db() as conn:
        row = conn.execute(
            "SELECT id, login, password_hash, role, is_active FROM users WHERE login = %s",
            (login,),
        ).fetchone()

    if not row or not row["is_active"] or not verify_password(password, row["password_hash"]):
        _register_failure(login)
        return None

    _clear_failures(login)
    with get_db() as conn:
        conn.execute("UPDATE users SET last_login_at = NOW() WHERE id = %s", (row["id"],))
        conn.commit()
    return {"id": row["id"], "login": row["login"], "role": row["role"]}


def bar_enabled() -> bool:
    """Есть ли активная учётка бармена. Нужна только для совместимости /api/auth/mode."""
    try:
        with get_db() as conn:
            row = conn.execute(
                "SELECT 1 FROM users WHERE role = 'bar' AND is_active LIMIT 1"
            ).fetchone()
        return bool(row)
    except Exception:
        return bool(BAR_LOGIN and BAR_PASSWORD)


def user_from_request(request: Request) -> dict | None:
    for header in ("x-pwa-token", "x-bar-token"):
        token = request.headers.get(header, "")
        if token:
            parsed = parse_access_token(token)
            if parsed:
                return parsed
    return None


async def verify_bar_user(request: Request):
    """Пускает владельца и бармена: оба видят меню и себестоимость."""
    user = user_from_request(request)
    if user:
        return {"id": user["id"], "role": user["role"]}
    raise HTTPException(status_code=401, detail="Unauthorized")


async def verify_bar_admin(request: Request):
    """Только владелец: настройки, заявка и финансовые итоги."""
    user = user_from_request(request)
    if user and user["role"] == "admin":
        return {"id": user["id"], "role": "admin"}
    raise HTTPException(status_code=403, detail="Только для владельца")
