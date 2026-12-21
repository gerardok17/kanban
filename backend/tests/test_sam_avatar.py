import pytest
from fastapi.testclient import TestClient

from app import main
from app.main import app, sessions

# The avatar needs a session but no database: the session lookup is in memory.
# Without the `with` block the app lifespan (database initialisation) never runs.
client = TestClient(app)
TOKEN = "sam-avatar-test-session"


@pytest.fixture
def avatar_dir(tmp_path, monkeypatch):
    monkeypatch.setattr(main, "SAM_AVATAR_DIR", tmp_path)
    sessions[TOKEN] = "pathfinder@example.com"
    yield tmp_path
    sessions.pop(TOKEN, None)
    client.cookies.clear()


def get(mood: str, signed_in: bool = True):
    client.cookies.clear()
    if signed_in:
        client.cookies.set("session", TOKEN)
    return client.get(f"/api/sam/avatar/{mood}")


def test_only_signed_in_users_see_the_avatar(avatar_dir) -> None:
    (avatar_dir / "sam-happy-1024.webp").write_bytes(b"RIFF-large")
    assert get("happy", signed_in=False).status_code == 401


def test_it_serves_the_smallest_copy_privately(avatar_dir) -> None:
    (avatar_dir / "sam-happy-1024.webp").write_bytes(b"RIFF-large")
    response = get("happy")
    assert response.status_code == 200
    assert response.content == b"RIFF-large"
    assert response.headers["content-type"] == "image/webp"
    assert response.headers["cache-control"] == "private, max-age=86400"
    assert response.headers["x-content-type-options"] == "nosniff"

    (avatar_dir / "sam-happy-256.webp").write_bytes(b"RIFF-small")
    assert get("happy").content == b"RIFF-small"


def test_unknown_moods_and_missing_files_are_404(avatar_dir) -> None:
    (avatar_dir / "sam-serious-256.webp").write_bytes(b"RIFF")
    # Not a listed mood yet, even though its file is there.
    assert get("serious").status_code == 404
    assert get("..%2Fsecrets").status_code == 404
    # A listed mood whose file was not copied to the host.
    assert get("happy").status_code == 404
