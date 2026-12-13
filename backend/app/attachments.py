"""Card attachment files on disk.

Files live flat under UPLOADS_DIR, each named by its server-generated attachment
id (URL-safe characters only), so nothing a client sends ever becomes part of a
path. Their metadata lives in the `card_attachments` table.
"""

import os
from pathlib import Path

# In the container this directory is a bind mount of a folder on the host, so
# files survive the container being replaced on every deploy.
UPLOADS_DIR = Path(os.getenv("UPLOADS_DIR", "/app/data/uploads"))

ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024
ATTACHMENTS_PER_CARD = 20

ALLOWED_TYPES = "PDF, PNG, JPG, GIF, or WEBP"


def sniff_content_type(data: bytes) -> str | None:
    """The file's type from its first bytes, never from its name or the client's
    claim; None for anything that is not an allowed type."""
    if data.startswith(b"%PDF-"):
        return "application/pdf"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data.startswith((b"GIF87a", b"GIF89a")):
        return "image/gif"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None


def path_for(attachment_id: str) -> Path:
    return UPLOADS_DIR / attachment_id


def write(attachment_id: str, data: bytes) -> None:
    UPLOADS_DIR.mkdir(parents=True, exist_ok=True)
    path_for(attachment_id).write_bytes(data)


def remove(attachment_ids: list[str]) -> None:
    for attachment_id in attachment_ids:
        path_for(attachment_id).unlink(missing_ok=True)
