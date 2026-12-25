import pytest
from fastapi.testclient import TestClient

from app.main import (
    BOARD_TITLE_MAX_LENGTH,
    CARD_DETAILS_MAX_LENGTH,
    CARD_MESSAGE_MAX_LENGTH,
    CARD_TITLE_MAX_LENGTH,
    app,
)

# Request-body validation runs before the route handler, so these checks need
# neither a session nor a database. Without the `with` block the app lifespan
# (database initialisation) never runs.
client = TestClient(app)


def create_card(title: str, details: str = "") -> int:
    response = client.post(
        "/api/board/cards",
        json={"columnId": "col-1", "title": title, "details": details},
    )
    return response.status_code


def update_card(title: str, details: str | None = None) -> int:
    response = client.patch("/api/board/cards/card-1", json={"title": title, "details": details})
    return response.status_code


def test_create_card_rejects_title_over_limit() -> None:
    assert create_card("x" * (CARD_TITLE_MAX_LENGTH + 1)) == 422


def test_create_card_rejects_details_over_limit() -> None:
    assert create_card("ok", "x" * (CARD_DETAILS_MAX_LENGTH + 1)) == 422


def test_create_card_at_limits_passes_validation() -> None:
    # Reaches the handler, which rejects the request for having no session.
    assert create_card("x" * CARD_TITLE_MAX_LENGTH, "x" * CARD_DETAILS_MAX_LENGTH) == 401


def test_update_card_rejects_title_over_limit() -> None:
    assert update_card("x" * (CARD_TITLE_MAX_LENGTH + 1)) == 422


def test_update_card_rejects_details_over_limit() -> None:
    assert update_card("ok", "x" * (CARD_DETAILS_MAX_LENGTH + 1)) == 422


def test_update_card_at_limits_passes_validation() -> None:
    assert update_card("x" * CARD_TITLE_MAX_LENGTH, "x" * CARD_DETAILS_MAX_LENGTH) == 401


def post_message(body: str) -> int:
    return client.post("/api/board/cards/card-1/messages", json={"body": body}).status_code


def edit_message(body: str) -> int:
    return client.patch("/api/board/cards/card-1/messages/msg-1", json={"body": body}).status_code


def test_messages_reject_a_body_over_limit() -> None:
    assert post_message("x" * (CARD_MESSAGE_MAX_LENGTH + 1)) == 422
    assert edit_message("x" * (CARD_MESSAGE_MAX_LENGTH + 1)) == 422


def test_messages_at_limit_pass_validation() -> None:
    assert post_message("x" * CARD_MESSAGE_MAX_LENGTH) == 401
    assert edit_message("x" * CARD_MESSAGE_MAX_LENGTH) == 401


def create_with_target(target_date) -> int:
    body = {"columnId": "col-1", "title": "ok", "targetDate": target_date}
    return client.post("/api/board/cards", json=body).status_code


def update_with_target(target_date) -> int:
    body = {"title": "ok", "targetDate": target_date}
    return client.patch("/api/board/cards/card-1", json=body).status_code


def test_target_date_must_be_a_calendar_day() -> None:
    for bad in ("2026-12-24T10:00:00", "24/12/2026", "2026-02-30", "", 1766534400, "0202-12-24"):
        assert create_with_target(bad) == 422, bad
        assert update_with_target(bad) == 422, bad


def test_a_target_date_or_none_passes_validation() -> None:
    for good in ("2026-12-24", "1000-01-01", "9999-12-31", None):
        assert create_with_target(good) == 401, good
        assert update_with_target(good) == 401, good


@pytest.mark.parametrize(("method", "path"), [("POST", "/api/boards"), ("PATCH", "/api/boards/board-1")])
def test_board_titles_have_a_limit(method: str, path: str) -> None:
    def send(title: str) -> int:
        return client.request(method, path, json={"title": title}).status_code

    assert send("x" * (BOARD_TITLE_MAX_LENGTH + 1)) == 422
    assert send("x" * BOARD_TITLE_MAX_LENGTH) == 401
