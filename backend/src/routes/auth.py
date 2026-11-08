"""Вход в BarChecker. Роль приходит из таблицы users, а не из запроса."""

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel

from ..auth import (
    bar_enabled, generate_access_token, parse_access_token, verify_bar_user,
    verify_credentials,
)

router = APIRouter(tags=["auth"])


class LoginRequest(BaseModel):
    login: str = ""
    password: str = ""


@router.get("/mode")
def auth_mode():
    """Публично: старый фронтенд спрашивает, включён ли бар."""
    return {"demo": False, "bar": bar_enabled()}


@router.post("/login")
def login(data: LoginRequest):
    user = verify_credentials(data.login, data.password)
    if not user:
        raise HTTPException(status_code=403, detail="Неверный логин или пароль")
    return {
        "token": generate_access_token(user["role"], user["id"]),
        "role": user["role"],
        "login": user["login"],
    }


@router.get("/check")
def check(user=Depends(verify_bar_user)):
    return {"valid": True, "role": user["role"]}


@router.get("/pwa-check")
def pwa_check(request: Request):
    token = request.headers.get("x-pwa-token", "")
    parsed = parse_access_token(token)
    if not parsed or parsed["role"] != "admin":
        raise HTTPException(status_code=401, detail="Invalid token")
    return {"valid": True}
