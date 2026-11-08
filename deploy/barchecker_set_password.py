#!/usr/bin/env python3
"""Сменить пароль владельца BarChecker и записать его в credentials.txt.

Запуск (на сервере, от root):
    sudo /var/www/barchecker-app/backend/.venv/bin/python \
        /var/www/barchecker-app/deploy/barchecker_set_password.py

Без аргументов генерирует случайный пароль. Можно передать свой:
    ... barchecker_set_password.py --password "новый-пароль"

Пароль не печатается в консоль: он пишется в /var/www/barchecker/credentials.txt.
"""

import argparse
import json
import os
import re
import secrets
import string
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

ENV = Path(os.getenv("BARCHECKER_ENV", "/var/www/barchecker/app.env"))
CRED = Path(os.getenv("BARCHECKER_CREDENTIALS", "/var/www/barchecker/credentials.txt"))
BACKEND = Path("/var/www/barchecker-app/backend")
sys.path.insert(0, str(BACKEND))


def read_env() -> dict:
    out = {}
    for line in ENV.read_text(encoding="utf-8").splitlines():
        if "=" in line and not line.strip().startswith("#"):
            key, value = line.split("=", 1)
            out[key.strip()] = value.strip()
    return out


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--password", help="свой пароль; без него — случайный")
    args = parser.parse_args()

    if os.geteuid() != 0:
        raise SystemExit("Запустите от root: sudo ... barchecker_set_password.py")

    alphabet = string.ascii_letters + string.digits
    password = args.password or "".join(secrets.choice(alphabet) for _ in range(20))
    if len(password) < 8:
        raise SystemExit("Пароль слишком короткий: минимум 8 символов")
    if any(ch.isspace() for ch in password):
        raise SystemExit("Пароль не должен содержать пробелы")

    text = ENV.read_text(encoding="utf-8")
    line = f"PWA_PASSWORD={password}"
    if re.search(r"^PWA_PASSWORD=.*$", text, flags=re.M):
        text = re.sub(r"^PWA_PASSWORD=.*$", line, text, flags=re.M)
    else:
        text += "\n" + line + "\n"
    ENV.write_text(text, encoding="utf-8")
    os.chmod(ENV, 0o600)

    env = read_env()
    for key, value in env.items():
        os.environ[key] = value

    import psycopg2
    from src.passwords import hash_password

    conn = psycopg2.connect(env["DATABASE_URL"])
    try:
        with conn:
            with conn.cursor() as cur:
                cur.execute(
                    "UPDATE users SET password_hash=%s WHERE login=%s",
                    (hash_password(password), env.get("ADMIN_LOGIN", "owner")),
                )
                if cur.rowcount == 0:
                    cur.execute(
                        "INSERT INTO users (login, password_hash, role) "
                        "VALUES (%s,%s,'admin')",
                        (env.get("ADMIN_LOGIN", "owner"), hash_password(password)),
                    )
    finally:
        conn.close()

    login = env.get("ADMIN_LOGIN", "owner")
    CRED.write_text(
        "URL: https://client.blackdeepsky.by\n"
        f"Логин: {login}\n"
        f"Пароль: {password}\n\n"
        f"Обновлено {time.strftime('%d.%m.%Y %H:%M')}.\n",
        encoding="utf-8",
    )
    os.chmod(CRED, 0o600)

    subprocess.run(["systemctl", "restart", "barchecker"], check=True)

    # Проверяем, что новый пароль действительно принимается.
    body = json.dumps({"login": login, "password": password}).encode()
    for _ in range(10):
        try:
            req = urllib.request.Request(
                "http://127.0.0.1:8100/api/auth/login",
                data=body, headers={"content-type": "application/json"})
            with urllib.request.urlopen(req, timeout=10) as resp:
                if resp.status == 200 and "token" in json.load(resp):
                    print("Пароль обновлён, вход проверен.")
                    print(f"Логин и пароль: {CRED}")
                    return
        except Exception:
            time.sleep(0.5)
    raise SystemExit("Пароль записан, но сервис не ответил — проверьте barchecker")


if __name__ == "__main__":
    main()
