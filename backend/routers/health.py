from fastapi import APIRouter, Response

from backend.config import settings
from backend.core.database import db_session
from backend.core.websocket_manager import manager
from backend.models.schemas import HealthResponse

router = APIRouter(tags=["health"])


@router.get("/health", response_model=HealthResponse, summary="Проверка работоспособности сервиса")
def health_check(response: Response) -> HealthResponse:
    db_status = "ok"
    try:
        with db_session() as conn:
            conn.execute("SELECT 1").fetchone()
    except Exception:
        db_status = "error"
        response.status_code = 503

    return HealthResponse(
        status="ok" if db_status == "ok" else "error",
        database=db_status,  # type: ignore[arg-type]
        websocket=manager.stats(),
        environment=settings.app_env,
    )
