from fastapi.testclient import TestClient


def test_health_endpoint(client: TestClient) -> None:
    res = client.get("/health")
    assert res.status_code == 200
    data = res.json()
    assert data["status"] == "ok"
    assert data["database"] == "ok"
    assert "active_connections" in data["websocket"]


def test_cors_allowed_origin(client: TestClient) -> None:
    res = client.options(
        "/api/v1/groups",
        headers={
            "Origin": "http://localhost:3000",
            "Access-Control-Request-Method": "GET",
        },
    )
    assert res.status_code == 200
    assert res.headers.get("access-control-allow-origin") == "http://localhost:3000"
    assert res.headers.get("access-control-allow-credentials") == "true"


def test_cors_disallowed_origin(client: TestClient) -> None:
    res = client.get("/api/v1/groups", headers={"Origin": "https://evil.example.com"})
    assert res.status_code == 200
    assert res.headers.get("access-control-allow-origin") is None


def test_groups_endpoint(client: TestClient) -> None:
    res = client.get("/api/v1/groups")
    assert res.status_code == 200
    groups = res.json()
    assert len(groups) == 2
    assert groups[0]["name"] == "ИС-21"


def test_unauthorized_requests_rejected(client: TestClient) -> None:
    assert client.get("/api/v1/schedule?week=2026-11-23").status_code == 401
    assert client.get("/api/v1/changes").status_code == 401
    assert client.get("/api/v1/admin/weeks?week=2026-11-23").status_code == 401


def test_student_forbidden_on_admin_endpoints(
    client: TestClient, test_env: dict[str, str]
) -> None:
    headers = {"Authorization": f"Bearer {test_env['student1_token']}"}
    res = client.get("/api/v1/admin/weeks?week=2026-11-23", headers=headers)
    assert res.status_code == 403


def test_student_schedule_lesson_note_and_notifications(
    client: TestClient, test_env: dict[str, str]
) -> None:
    headers = {"Authorization": f"Bearer {test_env['student1_token']}"}

    sched_res = client.get("/api/v1/schedule?week=2026-11-23", headers=headers)
    assert sched_res.status_code == 200
    sched = sched_res.json()
    assert sched["group"]["id"] == "g1"
    assert len(sched["lessons"]) == 1
    assert sched["lessons"][0]["subject"] == "Математика"

    lesson_res = client.get("/api/v1/lessons/lesson-1", headers=headers)
    assert lesson_res.status_code == 200
    assert lesson_res.json()["room"] == "204"

    note_res = client.patch(
        "/api/v1/lessons/lesson-1/note",
        json={"text": "Взять тетрадь"},
        headers=headers,
    )
    assert note_res.status_code == 200
    assert note_res.json()["text"] == "Взять тетрадь"

    notif_res = client.get("/api/v1/notifications", headers=headers)
    assert notif_res.status_code == 200
    assert "preferences" in notif_res.json()


def test_student_cannot_access_other_group_lesson(
    client: TestClient, test_env: dict[str, str]
) -> None:
    headers = {"Authorization": f"Bearer {test_env['student2_token']}"}
    res = client.get("/api/v1/lessons/lesson-1", headers=headers)
    assert res.status_code == 404


def test_admin_schedule_update_and_optimistic_conflict(
    client: TestClient, test_env: dict[str, str]
) -> None:
    admin_headers = {"Authorization": f"Bearer {test_env['admin_token']}"}
    starts_at = int(test_env["starts_at"])
    ends_at = int(test_env["ends_at"])

    payload = {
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
                "room": "305",
                "lessonType": "Лекция",
                "status": "cancelled",
                "deliveryMode": "onsite",
            }
        ],
    }
    res = client.patch("/api/v1/admin/schedule", json=payload, headers=admin_headers)
    assert res.status_code == 200
    data = res.json()
    assert data["version"] == 2
    assert data["lessons"][0]["status"] == "cancelled"
    assert data["lessons"][0]["room"] == "305"

    # Re-sending stale version 1 must return 409 conflict
    conflict = client.patch("/api/v1/admin/schedule", json=payload, headers=admin_headers)
    assert conflict.status_code == 409
    assert conflict.json()["code"] == "SCHEDULE_CONFLICT"
