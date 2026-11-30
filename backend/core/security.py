import base64
import hashlib
import hmac
import json
import re
from threading import Lock
import time
from typing import Optional

from fastapi import Depends, HTTPException, Request, status

from backend.config import INSECURE_DEFAULT_SECRETS, settings
from backend.core.database import db_session
from backend.models.schemas import AuthUser

SESSION_COOKIE_NAME = "pary_session"
TOKEN_PATTERN = re.compile(r"^[-_A-Za-z0-9]{43}$")
SIGNED_TOKEN_PATTERN = re.compile(r"^[-_A-Za-z0-9]{1,2048}\.[-_A-Za-z0-9]{43}$")
SESSION_HASH_PATTERN = re.compile(r"^[0-9a-f]{64}$")

# Single-use jti cache for short-lived WebSocket tickets: {jti: expires_at_ms}
_USED_WS_JTIS: dict[str, int] = {}
_JTI_LOCK = Lock()


def hash_session_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _b64url_decode(data: str) -> bytes:
    padding = "=" * (-len(data) % 4)
    return base64.urlsafe_b64decode(data + padding)


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _prune_used_jtis(now_ms: int) -> None:
    expired = [jti for jti, exp in _USED_WS_JTIS.items() if exp <= now_ms]
    for jti in expired:
        _USED_WS_JTIS.pop(jti, None)


def verify_signed_token(token: str, expected_purpose: str) -> Optional[tuple[str, str]]:
    """Verify HMAC-SHA256 short-lived token minted by Next.js /api/auth/realtime-token."""
    if not SIGNED_TOKEN_PATTERN.fullmatch(token):
        return None
    parts = token.split(".", 1)
    if len(parts) != 2:
        return None
    payload_b64, sig_b64 = parts
    secret = settings.signing_secret
    if settings.app_env == "production" and (
        secret in INSECURE_DEFAULT_SECRETS or len(secret) < 24
    ):
        return None
    expected_sig = _b64url_encode(
        hmac.new(secret.encode("utf-8"), payload_b64.encode("ascii"), hashlib.sha256).digest()
    )
    if not hmac.compare_digest(sig_b64, expected_sig):
        return None
    try:
        payload = json.loads(_b64url_decode(payload_b64).decode("utf-8"))
    except Exception:
        return None

    now_ms = int(time.time() * 1000)
    if not isinstance(payload, dict):
        return None
    if payload.get("purpose") != expected_purpose:
        return None
    exp = payload.get("exp")
    sub = payload.get("sub")
    session_hash = payload.get("sid")
    if (type(exp) is not int or exp <= now_ms or exp - now_ms > 300_000
            or not isinstance(sub, str) or not sub
            or not isinstance(session_hash, str) or not SESSION_HASH_PATTERN.fullmatch(session_hash)):
        return None

    if expected_purpose == "ws":
        jti = payload.get("jti")
        if not isinstance(jti, str) or not jti:
            return None
        with _JTI_LOCK:
            _prune_used_jtis(now_ms)
            if jti in _USED_WS_JTIS:
                return None
            _USED_WS_JTIS[jti] = exp

    return sub, session_hash


def extract_token_from_request(request: Request) -> Optional[str]:
    auth = request.headers.get("authorization") or ""
    if auth.lower().startswith("bearer "):
        return auth[7:].strip()
    cookie_token = request.cookies.get(SESSION_COOKIE_NAME)
    if cookie_token:
        return cookie_token
    return None


def load_session_user(session_hash: str, user_id: Optional[str] = None) -> Optional[AuthUser]:
    with db_session() as conn:
        row = conn.execute(
            """
            SELECT u.id, u.login, u.role, u.group_id, u.created_at, u.login_change_required
            FROM sessions s INNER JOIN users u ON u.id = s.user_id
            WHERE s.token_hash = ? AND s.expires_at > ? AND (? IS NULL OR u.id = ?)
            LIMIT 1
            """,
            (session_hash, int(time.time() * 1000), user_id, user_id),
        ).fetchone()
    if not row:
        return None
    return AuthUser(
        id=str(row["id"]),
        login=str(row["login"]),
        role=str(row["role"]),
        groupId=str(row["group_id"]),
        createdAt=int(row["created_at"]),
        loginChangeRequired=bool(row["login_change_required"]),
    )


def authenticate_session(
    token: Optional[str], signed_purpose: str = "api"
) -> Optional[tuple[AuthUser, str]]:
    if not token:
        return None
    # 1. Short-lived signed token (cross-domain Vercel <-> Render)
    if "." in token:
        claims = verify_signed_token(token, signed_purpose)
        if not claims:
            return None
        user_id, session_hash = claims
    elif TOKEN_PATTERN.fullmatch(token):
        user_id, session_hash = None, hash_session_token(token)
    else:
        return None
    user = load_session_user(session_hash, user_id)
    return (user, session_hash) if user else None


def authenticate_token(token: Optional[str], signed_purpose: str = "api") -> Optional[AuthUser]:
    session = authenticate_session(token, signed_purpose)
    return session[0] if session else None


def get_optional_user(request: Request) -> Optional[AuthUser]:
    return authenticate_token(extract_token_from_request(request), "api")


def require_user(request: Request) -> AuthUser:
    user = authenticate_token(extract_token_from_request(request), "api")
    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"error": "Сессия закончилась. Войдите в профиль.", "code": "UNAUTHORIZED"},
        )
    if user.loginChangeRequired:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={"error": "Измените логин, чтобы продолжить.", "code": "LOGIN_CHANGE_REQUIRED"},
        )
    return user


def require_admin(user: AuthUser = Depends(require_user)) -> AuthUser:
    if user.role != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={"error": "Этот раздел доступен только администратору.", "code": "FORBIDDEN"},
        )
    return user


def is_ws_origin_allowed(origin: Optional[str]) -> bool:
    if not origin:
        return settings.app_env != "production"
    normalized = origin.strip().rstrip("/")
    return normalized in settings.cors_origins_list


def verify_internal_secret(provided: Optional[str]) -> bool:
    if not provided or not settings.internal_event_secret:
        return False
    if settings.app_env == "production" and (
        settings.internal_event_secret in INSECURE_DEFAULT_SECRETS
        or len(settings.internal_event_secret) < 24
    ):
        return False
    return hmac.compare_digest(provided, settings.internal_event_secret)
