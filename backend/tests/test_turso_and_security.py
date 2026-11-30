import base64
import hashlib
import hmac
import json
import time
import uuid
from unittest.mock import MagicMock

import pytest

from backend.config import Settings
from backend.core.database import TursoConnection
from backend.core.security import verify_signed_token


def _mint(secret: str, sub: str, purpose: str, ttl_ms: int = 60_000, jti: str | None = None) -> str:
    payload = {
        "sub": sub,
        "sid": "a" * 64,
        "purpose": purpose,
        "exp": int(time.time() * 1000) + ttl_ms,
        "jti": jti or str(uuid.uuid4()),
    }
    b64 = base64.urlsafe_b64encode(json.dumps(payload).encode()).rstrip(b"=").decode("ascii")
    sig = base64.urlsafe_b64encode(
        hmac.new(secret.encode(), b64.encode("ascii"), hashlib.sha256).digest()
    ).rstrip(b"=").decode("ascii")
    return f"{b64}.{sig}"


def test_production_rejects_default_or_short_secret() -> None:
    s1 = Settings(app_env="production", internal_event_secret="pary-local-internal-secret")
    with pytest.raises(RuntimeError):
        s1.validate_production_security()

    s1b = Settings(app_env="production", internal_event_secret="replace-with-unique-32-char-random-secret")
    with pytest.raises(RuntimeError):
        s1b.validate_production_security()

    s2 = Settings(app_env="production", internal_event_secret="short")
    with pytest.raises(RuntimeError):
        s2.validate_production_security()

    s3 = Settings(
        app_env="production",
        internal_event_secret="x" * 32,
        turso_database_url="libsql://pary-prod.turso.io",
        turso_auth_token="",
    )
    with pytest.raises(RuntimeError):
        s3.validate_production_security()


def test_signed_ws_ticket_is_single_use(monkeypatch: pytest.MonkeyPatch) -> None:
    from backend import config as cfg

    secret = "unit-test-unique-secret-32-chars-min"
    monkeypatch.setattr(cfg.settings, "internal_event_secret", secret)
    monkeypatch.setattr(cfg.settings, "realtime_token_secret", secret)

    ws_ticket = _mint(secret, "user-1", "ws")
    assert verify_signed_token(ws_ticket, "ws") == ("user-1", "a" * 64)
    # Second use of same single-use ws ticket must fail
    assert verify_signed_token(ws_ticket, "ws") is None

    # API token is reusable within TTL, but rejected for ws purpose
    api_token = _mint(secret, "user-1", "api")
    assert verify_signed_token(api_token, "ws") is None
    assert verify_signed_token(api_token, "api") == ("user-1", "a" * 64)
    assert verify_signed_token(api_token, "api") == ("user-1", "a" * 64)


def test_turso_hrana_pipeline_transaction() -> None:
    conn = TursoConnection("https://example.turso.io", "dummy-token")
    mock_client = MagicMock()
    mock_resp = MagicMock()
    mock_resp.json.return_value = {
        "baton": "baton-123",
        "results": [
            {
                "type": "ok",
                "response": {
                    "result": {
                        "cols": [{"name": "id"}, {"name": "name"}],
                        "rows": [[{"type": "text", "value": "g1"}, {"type": "text", "value": "ИС-21"}]],
                        "affected_row_count": 0,
                    }
                },
            }
        ],
    }
    mock_client.post.return_value = mock_resp
    conn._client = mock_client

    conn.execute("BEGIN IMMEDIATE")
    assert conn.in_transaction is True
    res = conn.execute("SELECT id, name FROM groups WHERE id = ?", ("g1",))
    row = res.fetchone()
    assert row is not None
    assert row["id"] == "g1"
    assert row[1] == "ИС-21"
    conn.commit()
    assert conn.in_transaction is False
