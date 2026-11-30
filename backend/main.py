from contextlib import asynccontextmanager
from typing import AsyncIterator

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from backend.config import settings
from backend.core.logging_config import logger
from backend.routers import admin, groups, health, notifications, schedule, ws


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    settings.validate_production_security()
    logger.info(
        "startup env=%s origins=%s db_mode=%s",
        settings.app_env,
        settings.cors_origins_list,
        "turso" if settings.is_turso else "sqlite",
    )
    yield
    logger.info("shutdown complete")


app = FastAPI(
    title=settings.app_name,
    version="1.0.0",
    description="Real-time REST + WebSocket backend для PWA-приложения расписания колледжа «Пары».",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins_list,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type", "Authorization", "X-Internal-Secret"],
)


@app.exception_handler(HTTPException)
async def http_exception_handler(_: Request, exc: HTTPException) -> JSONResponse:
    if isinstance(exc.detail, dict):
        return JSONResponse(status_code=exc.status_code, content=exc.detail)
    return JSONResponse(
        status_code=exc.status_code,
        content={"error": str(exc.detail), "code": "HTTP_ERROR"},
    )


app.include_router(health.router)
app.include_router(groups.router)
app.include_router(schedule.router)
app.include_router(notifications.router)
app.include_router(admin.router)
app.include_router(ws.router)
