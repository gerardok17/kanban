from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.main import FrontendFiles


def make_client(tmp_path) -> TestClient:
    (tmp_path / "index.html").write_text("<html></html>")
    (tmp_path / "_next" / "static" / "chunks").mkdir(parents=True)
    (tmp_path / "_next" / "static" / "chunks" / "app-abc123.js").write_text("// js")
    app = FastAPI()
    app.mount("/", FrontendFiles(directory=tmp_path, html=True), name="frontend")
    return TestClient(app)


def test_pages_must_be_revalidated(tmp_path) -> None:
    client = make_client(tmp_path)
    for path in ("/", "/index.html"):
        response = client.get(path)
        assert response.status_code == 200
        assert response.headers["cache-control"] == "no-cache"


def test_not_modified_page_keeps_no_cache(tmp_path) -> None:
    client = make_client(tmp_path)
    etag = client.get("/").headers["etag"]
    response = client.get("/", headers={"If-None-Match": etag})
    assert response.status_code == 304
    assert response.headers["cache-control"] == "no-cache"


def test_hashed_build_files_are_cached_for_good(tmp_path) -> None:
    client = make_client(tmp_path)
    response = client.get("/_next/static/chunks/app-abc123.js")
    assert response.status_code == 200
    assert response.headers["cache-control"] == "public, max-age=31536000, immutable"
