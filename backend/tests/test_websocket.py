import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from backend.core.websocket_manager import manager


def test_ws_rejects_unauthenticated_client(client: TestClient) -> None:
    with pytest.raises(WebSocketDisconnect) as exc_info:
        with client.websocket_connect("/ws"):
            pass
    assert exc_info.value.code == 4401


def test_ws_rejects_disallowed_origin(
    client: TestClient, test_env: dict[str, str]
) -> None:
    with pytest.raises(WebSocketDisconnect) as exc_info:
        with client.websocket_connect(
            f"/ws?token={test_env['student1_token']}",
            headers={"Origin": "https://evil.example.com"},
        ):
            pass
    assert exc_info.value.code == 4403


def test_ws_targeted_group_delivery_and_privacy_isolation(
    client: TestClient, test_env: dict[str, str]
) -> None:
    admin_headers = {"Authorization": f"Bearer {test_env['admin_token']}"}
    starts_at = int(test_env["starts_at"])
    ends_at = int(test_env["ends_at"])

    with client.websocket_connect(
        f"/ws?token={test_env['student1_token']}",
        headers={"Origin": "http://localhost:3000"},
    ) as ws_g1:
        ready1 = ws_g1.receive_json()
        assert ready1["type"] == "connection.ready"
        assert ready1["group_id"] == "g1"

        with client.websocket_connect(
            f"/ws?token={test_env['student2_token']}",
            headers={"Origin": "http://localhost:3000"},
        ) as ws_g2:
            ready2 = ws_g2.receive_json()
            assert ready2["type"] == "connection.ready"
            assert ready2["group_id"] == "g2"

            assert manager.stats()["active_connections"] == 2

            # Ping/Pong check
            ws_g1.send_json({"type": "ping"})
            pong = ws_g1.receive_json()
            assert pong["type"] == "pong"

            # Admin cancels lesson-1 in group g1
            res = client.patch(
                "/api/v1/admin/schedule",
                json={
                    "groupId": "g1",
                    "weekStart": "2026-11-23",
                    "version": 1,
                    "changes": [
                        {
                            "id": "lesson-1",
                            "startsAt": starts_at,
                            "endsAt": ends_at,
                            "subject": "Математика",
                            "teacher": "Иванов И.И.",
                            "room": "204",
                            "lessonType": "Лекция",
                            "status": "cancelled",
                            "deliveryMode": "onsite",
                        }
                    ],
                },
                headers=admin_headers,
            )
            assert res.status_code == 200

            # Student 1 (group g1) receives targeted lesson.cancelled + schedule.updated + broadcast
            ev1 = ws_g1.receive_json()
            assert ev1["type"] == "lesson.cancelled"
            assert ev1["group_id"] == "g1"
            assert ev1["entity_id"] == "lesson-1"
            assert ev1["payload"]["lesson"]["status"] == "cancelled"

            ev2 = ws_g1.receive_json()
            assert ev2["type"] == "schedule.updated"
            assert ev2["group_id"] == "g1"

            ev3 = ws_g1.receive_json()
            assert ev3["type"] == "schedule.broadcast_notice"

            # Student 2 (group g2) ONLY receives the non-private broadcast notice, NEVER targeted g1 lesson details
            ev_g2 = ws_g2.receive_json()
            assert ev_g2["type"] == "schedule.broadcast_notice"

    # After closing both sockets, manager must clean up active connections
    assert manager.stats()["active_connections"] == 0
