import pytest
from fastapi.testclient import TestClient

from app import main
from app.main import app, sessions

# The database layer is replaced with an in-memory fake, so these tests need no
# MariaDB. Without the `with` block the app lifespan (database init) never runs.
client = TestClient(app)

ROLES = {"owner@example.com": "admin", "friend@example.com": "user"}


@pytest.fixture(autouse=True)
def fake_database(monkeypatch: pytest.MonkeyPatch) -> dict[str, list]:
    calls: dict[str, list] = {"create": [], "update": [], "delete": []}

    def update(user_id: str, changes: dict, admin: str) -> None:
        if user_id == "user-owner" and changes.get("role", "admin") != "admin":
            raise ValueError("The first user is always an admin")
        calls["update"].append((user_id, changes, admin))

    def delete(user_id: str) -> str:
        calls["delete"].append(user_id)
        return "friend@example.com"

    monkeypatch.setattr(main.database, "role_for_username", ROLES.get)
    monkeypatch.setattr(
        main.database,
        "account_for_username",
        lambda username: {"email": username, "nickname": None, "pictureUrl": None, "role": ROLES.get(username), "language": "en"},
    )
    monkeypatch.setattr(main.database, "list_users", lambda: [])
    monkeypatch.setattr(
        main.database,
        "create_allowlisted_user",
        lambda user_id, email, role, nickname, language: calls["create"].append(
            (email, role, nickname, language)
        ),
    )
    monkeypatch.setattr(main.database, "update_user", update)
    monkeypatch.setattr(main.database, "delete_user", delete)

    sessions.clear()
    sessions["owner-token"] = "owner@example.com"
    sessions["friend-token"] = "friend@example.com"
    yield calls
    sessions.clear()
    client.cookies.clear()


def sign_in_as(token: str) -> None:
    client.cookies.set("session", token)


def test_session_reports_the_role() -> None:
    sign_in_as("friend-token")
    assert client.get("/api/auth/session").json()["role"] == "user"


@pytest.mark.parametrize(
    ("method", "path", "body"),
    [
        ("GET", "/api/users", None),
        ("POST", "/api/users", {"email": "new@example.com"}),
        ("PATCH", "/api/users/user-2", {"role": "admin"}),
        ("DELETE", "/api/users/user-2", None),
    ],
)
def test_user_administration_is_admin_only(
    method: str, path: str, body: dict | None, fake_database: dict[str, list]
) -> None:
    sign_in_as("friend-token")
    response = client.request(method, path, json=body)
    assert response.status_code == 403
    assert fake_database == {"create": [], "update": [], "delete": []}


def test_admin_adds_a_user_with_the_chosen_role(fake_database: dict[str, list]) -> None:
    sign_in_as("owner-token")
    assert client.post("/api/users", json={"email": "New@Example.com", "role": "admin"}).status_code == 201
    assert fake_database["create"] == [("new@example.com", "admin", None, "en")]


def test_new_users_default_to_the_user_role(fake_database: dict[str, list]) -> None:
    sign_in_as("owner-token")
    client.post("/api/users", json={"email": "new@example.com"})
    assert fake_database["create"] == [("new@example.com", "user", None, "en")]


def test_unknown_roles_are_rejected() -> None:
    sign_in_as("owner-token")
    assert client.post("/api/users", json={"email": "new@example.com", "role": "owner"}).status_code == 422
    assert client.patch("/api/users/user-2", json={"role": "superuser"}).status_code == 422


def test_admin_changes_a_role(fake_database: dict[str, list]) -> None:
    sign_in_as("owner-token")
    assert client.patch("/api/users/user-2", json={"role": "admin"}).status_code == 200
    assert fake_database["update"] == [("user-2", {"role": "admin"}, "owner@example.com")]


def test_the_first_user_cannot_be_demoted() -> None:
    sign_in_as("owner-token")
    response = client.patch("/api/users/user-owner", json={"role": "user"})
    assert response.status_code == 400
    assert response.json()["detail"] == "The first user is always an admin"


def test_deleting_a_user_signs_them_out_everywhere() -> None:
    sessions["friend-token-2"] = "friend@example.com"
    sign_in_as("owner-token")
    assert client.delete("/api/users/user-2").status_code == 200
    assert "friend-token" not in sessions
    assert "friend-token-2" not in sessions
    assert sessions == {"owner-token": "owner@example.com"}


def test_the_session_carries_the_header_details() -> None:
    sign_in_as("owner-token")
    assert client.get("/api/auth/session").json() == {
        "username": "owner@example.com",
        "email": "owner@example.com",
        "nickname": None,
        "pictureUrl": None,
        "role": "admin",
        "language": "en",
    }


@pytest.mark.parametrize(
    ("picture", "kept"),
    [
        ("https://lh3.googleusercontent.com/a/photo=s96-c", True),
        ("http://lh3.googleusercontent.com/a/photo", False),
        ("javascript:alert(1)", False),
        ("https://example.com/" + "x" * 1024, False),
        (None, False),
    ],
    ids=["google", "http", "javascript", "too-long", "none"],
)
def test_only_an_https_google_photo_is_kept(picture: str | None, kept: bool) -> None:
    assert main.google_picture_url({"picture": picture}) == (picture if kept else None)


def test_a_nickname_over_32_characters_is_rejected() -> None:
    sign_in_as("friend-token")
    assert client.patch("/api/profile", json={"nickname": "x" * 33}).status_code == 422


def test_a_nickname_must_be_printable() -> None:
    sign_in_as("friend-token")
    response = client.patch("/api/profile", json={"nickname": "Gerry\u0007"})
    assert response.status_code == 422


def test_admin_sets_a_nickname_when_adding_a_user(fake_database: dict[str, list]) -> None:
    sign_in_as("owner-token")
    body = {"email": "new@example.com", "nickname": "  Vetra "}
    assert client.post("/api/users", json=body).status_code == 201
    assert fake_database["create"] == [("new@example.com", "user", "Vetra", "en")]


@pytest.mark.parametrize(
    ("body", "changes"),
    [
        ({"nickname": "  Vetra "}, {"nickname": "Vetra"}),
        ({"nickname": "   "}, {"nickname": None}),
        ({"nickname": "Vetra", "role": "admin"}, {"nickname": "Vetra", "role": "admin"}),
        ({"language": "es"}, {"language": "es"}),
    ],
    ids=["set", "clear", "both", "language"],
)
def test_admin_edits_only_the_fields_sent(
    body: dict, changes: dict, fake_database: dict[str, list]
) -> None:
    sign_in_as("owner-token")
    assert client.patch("/api/users/user-2", json=body).status_code == 200
    assert fake_database["update"] == [("user-2", changes, "owner@example.com")]


@pytest.mark.parametrize("nickname", ["x" * 33, "Gerry\u0007"], ids=["too-long", "unprintable"])
def test_admins_follow_the_nickname_rules(nickname: str, fake_database: dict[str, list]) -> None:
    sign_in_as("owner-token")
    assert client.post("/api/users", json={"email": "n@example.com", "nickname": nickname}).status_code == 422
    assert client.patch("/api/users/user-2", json={"nickname": nickname}).status_code == 422
    assert fake_database == {"create": [], "update": [], "delete": []}


def test_admin_chooses_the_language_of_a_new_user(fake_database: dict[str, list]) -> None:
    sign_in_as("owner-token")
    assert client.post("/api/users", json={"email": "new@example.com", "language": "es"}).status_code == 201
    assert fake_database["create"] == [("new@example.com", "user", None, "es")]


def test_unknown_languages_are_rejected(fake_database: dict[str, list]) -> None:
    sign_in_as("owner-token")
    assert client.post("/api/users", json={"email": "new@example.com", "language": "fr"}).status_code == 422
    assert client.patch("/api/users/user-2", json={"language": "fr"}).status_code == 422
    assert fake_database == {"create": [], "update": [], "delete": []}


def test_the_profile_rejects_unknown_languages() -> None:
    sign_in_as("friend-token")
    assert client.patch("/api/profile", json={"language": "fr"}).status_code == 422
