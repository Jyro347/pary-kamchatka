import asyncio
import time
from typing import Optional

from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from starlette.concurrency import run_in_threadpool

from backend.config import settings
from backend.core.logging_config import logger
from backend.core.security import (
    SESSION_COOKIE_NAME,
    authenticate_session,
    is_ws_origin_allowed,
    load_session_user,
)
from backend.core.websocket_manager import manager

router = APIRouter(tags=["websocket"])


@router.websocket("/ws")
async def websocket_endpoint(
    websocket: WebSocket,
    ticket: Optional[str] = None,
    token: Optional[str] = None,
) -> None:
    origin = websocket.headers.get("origin")
    if not is_ws_origin_allowed(origin):
        logger.warning("ws_rejected_origin origin=%s", origin)
        await websocket.close(code=4403, reason="Origin not allowed")
        return

    protocols = websocket.scope.get("subprotocols", [])
    protocol_ticket = next((item[7:] for item in protocols if item.startswith("ticket.")), None)
    legacy_token = (ticket or token) if settings.app_env != "production" else None
    auth_token = protocol_ticket or legacy_token or websocket.cookies.get(SESSION_COOKIE_NAME)
    session = await run_in_threadpool(authenticate_session, auth_token, "ws")
    if not session or session[0].loginChangeRequired:
        logger.warning("ws_rejected_unauthenticated")
        await websocket.close(code=4401, reason="Unauthorized")
        return

    user, session_hash = session
    await manager.connect(websocket, user.id, user.groupId, user.role,
                          subprotocol="pary-v1" if "pary-v1" in protocols else None)
    last_check = time.monotonic()
    try:
        await websocket.send_json(
            {
                "type": "connection.ready",
                "entity_id": user.id,
                "group_id": user.groupId,
                "timestamp": int(time.time() * 1000),
                "payload": {
                    "userId": user.id,
                    "groupId": user.groupId,
                    "role": user.role,
                },
            }
        )
        while True:
            if time.monotonic() - last_check >= 60:
                current = await run_in_threadpool(load_session_user, session_hash, user.id)
                if not current or current.loginChangeRequired or current.groupId != user.groupId or current.role != user.role:
                    await websocket.close(code=4000, reason="Session changed")
                    return
                last_check = time.monotonic()
            raw = await asyncio.wait_for(websocket.receive_json(), timeout=70)
            if isinstance(raw, dict) and raw.get("type") == "ping":
                await websocket.send_json(
                    {
                        "type": "pong",
                        "timestamp": int(time.time() * 1000),
                    }
                )
    except WebSocketDisconnect:
        pass
    except TimeoutError:
        await websocket.close(code=1001, reason="Heartbeat timeout")
    except Exception as exc:
        logger.warning("ws_error user=%s err=%s", user.id, exc)
    finally:
        await manager.disconnect(websocket)
