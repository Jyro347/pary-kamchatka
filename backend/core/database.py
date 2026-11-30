import sqlite3
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Iterator, Optional, Sequence

import httpx

from backend.config import settings


class DBRow(dict):
    """Row supporting both column-name dict lookup and positional indexing."""

    def __init__(self, columns: list[str], values: list[Any]) -> None:
        super().__init__(zip(columns, values))
        self._values = values

    def __getitem__(self, key: Any) -> Any:
        if isinstance(key, int):
            return self._values[key]
        return super().__getitem__(key)


class DBResult:
    """Unified cursor-like result for SQLite and Turso Hrana HTTP v2."""

    def __init__(self, rows: list[Any], rowcount: int = 0) -> None:
        self._rows = rows
        self.rowcount = rowcount

    def fetchone(self) -> Optional[Any]:
        return self._rows[0] if self._rows else None

    def fetchall(self) -> list[Any]:
        return self._rows


def _encode_hrana_arg(value: Any) -> dict[str, Any]:
    if value is None:
        return {"type": "null"}
    if isinstance(value, bool):
        return {"type": "integer", "value": str(int(value))}
    if isinstance(value, int):
        return {"type": "integer", "value": str(value)}
    if isinstance(value, float):
        return {"type": "float", "value": value}
    return {"type": "text", "value": str(value)}


def _decode_hrana_value(cell: dict[str, Any]) -> Any:
    ctype = cell.get("type")
    if ctype == "null":
        return None
    if ctype == "integer":
        return int(cell["value"])
    if ctype == "float":
        return float(cell["value"])
    return cell.get("value")


class TursoConnection:
    """Turso Hrana HTTP v2 Pipeline client with sqlite3-compatible transaction API."""

    def __init__(self, base_url: str, auth_token: str) -> None:
        self._endpoint = f"{base_url}/v2/pipeline"
        self._client = httpx.Client(
            headers={
                "Authorization": f"Bearer {auth_token}",
                "Content-Type": "application/json",
            },
            timeout=10.0,
        )
        self._baton: Optional[str] = None
        self.in_transaction = False

    def _pipeline(self, requests: list[dict[str, Any]]) -> dict[str, Any]:
        payload: dict[str, Any] = {"requests": requests}
        if self._baton:
            payload["baton"] = self._baton
        resp = self._client.post(self._endpoint, json=payload)
        resp.raise_for_status()
        data = resp.json()
        self._baton = data.get("baton")
        return data

    def execute(self, sql: str, params: Sequence[Any] = ()) -> DBResult:
        command = sql.strip().split(maxsplit=1)[0].upper() if sql.strip() else ""
        stmt: dict[str, Any] = {"sql": sql}
        if params:
            stmt["args"] = [_encode_hrana_arg(p) for p in params]
        data = self._pipeline([{"type": "execute", "stmt": stmt}])
        res = data["results"][0]
        if res["type"] == "error":
            err = res.get("error", {})
            raise sqlite3.OperationalError(err.get("message", "Turso query failed"))
        inner = res["response"]["result"]
        if command == "BEGIN":
            if not self._baton:
                raise sqlite3.OperationalError("Turso did not return a transaction baton")
            self.in_transaction = True
        cols = [c["name"] for c in inner.get("cols", [])]
        rows = [
            DBRow(cols, [_decode_hrana_value(cell) for cell in row])
            for row in inner.get("rows", [])
        ]
        return DBResult(rows=rows, rowcount=int(inner.get("affected_row_count", 0)))

    def commit(self) -> None:
        if self.in_transaction:
            try:
                self.execute("COMMIT")
            finally:
                self.in_transaction = False
                self._close_baton()

    def rollback(self) -> None:
        if self.in_transaction:
            try:
                self.execute("ROLLBACK")
            finally:
                self.in_transaction = False
                self._close_baton()

    def _close_baton(self) -> None:
        if self._baton:
            try:
                self._pipeline([{"type": "close"}])
            except Exception:
                pass
            self._baton = None

    def close(self) -> None:
        self._close_baton()
        self._client.close()


class SQLiteConnection:
    """Thin wrapper over sqlite3.Connection matching TursoConnection interface."""

    def __init__(self, conn: sqlite3.Connection) -> None:
        self._conn = conn

    @property
    def in_transaction(self) -> bool:
        return self._conn.in_transaction

    def execute(self, sql: str, params: Sequence[Any] = ()) -> sqlite3.Cursor:
        return self._conn.execute(sql, params)

    def commit(self) -> None:
        self._conn.commit()

    def rollback(self) -> None:
        self._conn.rollback()

    def close(self) -> None:
        self._conn.close()


def get_db_path() -> str:
    return settings.sqlite_path


def connect_db() -> SQLiteConnection | TursoConnection:
    if settings.is_turso:
        return TursoConnection(settings.turso_http_url, settings.turso_auth_token)
    db_path = get_db_path()
    if db_path != ":memory:":
        Path(db_path).parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(db_path, timeout=5.0, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA busy_timeout = 5000")
    return SQLiteConnection(conn)


@contextmanager
def db_session() -> Iterator[SQLiteConnection | TursoConnection]:
    conn = connect_db()
    try:
        yield conn
    finally:
        conn.close()
