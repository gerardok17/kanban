import os
import re
from contextlib import asynccontextmanager
from datetime import date
from typing import Literal
from pathlib import Path
from secrets import token_urlsafe

from authlib.integrations.starlette_client import OAuth
from fastapi import Cookie, FastAPI, File, HTTPException, Request, Response, UploadFile, status
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, field_validator
from starlette.middleware.sessions import SessionMiddleware

from . import attachments, database


@asynccontextmanager
async def lifespan(_app: FastAPI):
    # Create tables and seed on startup — not at import, so the module can be
    # imported without a live database.
    database.initialize_database()
    yield


app = FastAPI(title="Project Management MVP", lifespan=lifespan)


class RefusedError(HTTPException):
    """A refusal the app explains to the user. The response carries a stable
    `code` next to the English `detail`; the app has a text for each code, in
    every language (frontend/src/i18n)."""

    def __init__(self, status_code: int, code: str, detail: str) -> None:
        super().__init__(status_code=status_code, detail=detail)
        self.code = code


@app.exception_handler(RefusedError)
async def refused(_request: Request, error: RefusedError) -> JSONResponse:
    return JSONResponse({"detail": error.detail, "code": error.code}, status_code=error.status_code)


# In-memory session tokens mapped to their username (cleared on restart).
sessions: dict[str, str] = {}

# --- Google OIDC ("Sign in with Google") -----------------------------------
GOOGLE_CLIENT_ID = os.getenv("GOOGLE_CLIENT_ID", "")
GOOGLE_CLIENT_SECRET = os.getenv("GOOGLE_CLIENT_SECRET", "")
GOOGLE_REDIRECT_URI = os.getenv("GOOGLE_REDIRECT_URI", "")
# Signs the short-lived cookie that carries the OAuth state/nonce between the
# login redirect and the callback. Set a real random value in production.
SESSION_SECRET = os.getenv("SESSION_SECRET", "dev-insecure-session-secret")
# Mark auth cookies Secure (HTTPS-only) in production. Off by default so local
# http://localhost development still works; set SESSION_COOKIE_SECURE=true wherever
# the app is served over HTTPS (e.g. behind the Cloudflare tunnel).
COOKIE_SECURE = os.getenv("SESSION_COOKIE_SECURE", "false").lower() in ("1", "true", "yes")

# Distinct cookie name: the app's own auth cookie is "session"; this one only
# carries the transient OAuth state/nonce, so they must not collide.
app.add_middleware(
    SessionMiddleware,
    secret_key=SESSION_SECRET,
    session_cookie="oauth_state",
    same_site="lax",
    https_only=COOKIE_SECURE,
)

oauth = OAuth()
google_enabled = bool(GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET)
if google_enabled:
    oauth.register(
        name="google",
        client_id=GOOGLE_CLIENT_ID,
        client_secret=GOOGLE_CLIENT_SECRET,
        server_metadata_url="https://accounts.google.com/.well-known/openid-configuration",
        # The email signs you in; `profile` adds the photo shown on your profile
        # and in the header. The login page says what is kept.
        client_kwargs={"scope": "openid email profile"},
    )


# Card field limits. Enforced here, not only in the UI, so every client (the web
# app today, API/MCP clients later) gets the same 422 on oversized input.
# `details` is Markdown, so its limit counts the markup characters too.
CARD_TITLE_MAX_LENGTH = 64
CARD_DETAILS_MAX_LENGTH = 5000


# A target date is a calendar day, exactly "YYYY-MM-DD": no timestamps or
# times. MariaDB's DATE starts at year 1000, so a mistyped year such as 0202
# gets a 422 instead of a database error.
TARGET_DATE_PATTERN = re.compile(r"\d{4}-\d{2}-\d{2}")
TARGET_DATE_MIN = date(1000, 1, 1)


def _parse_target_date(value: object) -> date | None:
    if value is None:
        return None
    if not isinstance(value, str) or not TARGET_DATE_PATTERN.fullmatch(value):
        raise ValueError("Target date must be YYYY-MM-DD")
    parsed = date.fromisoformat(value)  # rejects impossible days, like Feb 30th
    if parsed < TARGET_DATE_MIN:
        raise ValueError("Target date must be in year 1000 or later")
    return parsed


class CardCreateRequest(BaseModel):
    columnId: str
    title: str = Field(max_length=CARD_TITLE_MAX_LENGTH)
    details: str = Field(default="", max_length=CARD_DETAILS_MAX_LENGTH)
    labelIds: list[str] = Field(default_factory=list)
    targetDate: date | None = None

    check_target_date = field_validator("targetDate", mode="before")(_parse_target_date)


class CardUpdateRequest(BaseModel):
    title: str = Field(max_length=CARD_TITLE_MAX_LENGTH)
    details: str | None = Field(default=None, max_length=CARD_DETAILS_MAX_LENGTH)
    # The card's status is its column: a different one moves the card to its end.
    columnId: str | None = None
    # The card's labels, replacing the ones it has; None leaves them as they are.
    labelIds: list[str] | None = None
    # Left out keeps the card's target date; null clears it.
    targetDate: date | None = None

    check_target_date = field_validator("targetDate", mode="before")(_parse_target_date)


# A card message is Markdown, like a card's details; the limit counts the markup.
CARD_MESSAGE_MAX_LENGTH = 2000


class CardMessageRequest(BaseModel):
    body: str = Field(max_length=CARD_MESSAGE_MAX_LENGTH)


class CardMoveRequest(BaseModel):
    columnId: str
    position: int


# Short enough for the board selector. Older, longer titles keep working.
BOARD_TITLE_MAX_LENGTH = 24


class BoardCreateRequest(BaseModel):
    title: str = Field(max_length=BOARD_TITLE_MAX_LENGTH)


class BoardRenameRequest(BaseModel):
    title: str = Field(max_length=BOARD_TITLE_MAX_LENGTH)


class BoardShareRequest(BaseModel):
    email: str


# Label names show as chips on cards, so they stay short.
LABEL_NAME_MAX_LENGTH = 16
# Mirrors database.LABEL_COLORS.
LabelColor = Literal["blue", "green", "yellow", "red", "gray", "purple", "pink", "orange"]


class LabelRequest(BaseModel):
    name: str = Field(max_length=LABEL_NAME_MAX_LENGTH)
    color: LabelColor


# App-level roles; mirrors database.USER_ROLES.
UserRole = Literal["admin", "user"]
# The languages the app can be shown in.
UserLanguage = Literal["en", "es"]


NICKNAME_MAX_LENGTH = 32


def clean_nickname(nickname: str) -> str | None:
    """Trimmed; None when empty, and the app shows the email again."""
    nickname = nickname.strip()
    if not nickname.isprintable():
        raise HTTPException(status_code=422, detail="The nickname has characters that cannot be shown")
    return nickname or None


class UserCreateRequest(BaseModel):
    email: str
    role: UserRole = "user"
    nickname: str = Field(default="", max_length=NICKNAME_MAX_LENGTH)
    language: UserLanguage = "en"


class UserUpdateRequest(BaseModel):
    # An omitted field keeps its value; an empty nickname clears it.
    role: UserRole | None = None
    nickname: str | None = Field(default=None, max_length=NICKNAME_MAX_LENGTH)
    language: UserLanguage | None = None


def require_session(session: str | None) -> str:
    if session is None or session not in sessions:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Not authenticated")
    return sessions[session]


def require_admin(session: str | None) -> str:
    # The role is read from the database on every request, so a role change or a
    # deleted user takes effect immediately rather than when the session expires.
    username = require_session(session)
    if database.role_for_username(username) != "admin":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Admins only")
    return username


def revoke_sessions(username: str) -> None:
    for token in [token for token, owner in sessions.items() if owner == username]:
        sessions.pop(token, None)


@app.get("/api/auth/session")
def get_session(session: str | None = Cookie(default=None)) -> dict[str, str | None]:
    username = require_session(session)
    account = database.account_for_username(username) or {}
    return {
        "username": username,
        "email": account.get("email"),
        "nickname": account.get("nickname"),
        "pictureUrl": account.get("pictureUrl"),
        "role": account.get("role"),
        "language": account.get("language"),
    }


@app.post("/api/auth/logout")
def logout(response: Response, session: str | None = Cookie(default=None)) -> dict[str, str]:
    if session is not None:
        sessions.pop(session, None)
    response.delete_cookie("session", samesite="lax", secure=COOKIE_SECURE)
    return {"status": "signed_out"}


@app.get("/api/auth/google/login")
async def google_login(request: Request):
    if not google_enabled:
        raise HTTPException(status_code=503, detail="Google sign-in is not configured")
    redirect_uri = GOOGLE_REDIRECT_URI or str(request.url_for("google_callback"))
    return await oauth.google.authorize_redirect(request, redirect_uri)


def google_picture_url(userinfo: dict) -> str | None:
    """The Google profile photo URL, kept only if it is an https URL that fits
    the column; anything else means no photo (the app shows initials)."""
    picture = userinfo.get("picture")
    if isinstance(picture, str) and picture.startswith("https://") and len(picture) <= 1024:
        return picture
    return None


@app.get("/api/auth/google/callback", name="google_callback")
async def google_callback(request: Request):
    if not google_enabled:
        raise HTTPException(status_code=503, detail="Google sign-in is not configured")
    # A rejected/failed exchange must never 500 the user onto a blank page; send
    # them back to the login screen with an error the UI can explain.
    try:
        token = await oauth.google.authorize_access_token(request)
    except Exception:
        return RedirectResponse(url="/?auth_error=google", status_code=status.HTTP_303_SEE_OTHER)
    userinfo = token.get("userinfo") or {}
    email = (userinfo.get("email") or "").strip()
    if not email or not userinfo.get("email_verified"):
        return RedirectResponse(url="/?auth_error=google", status_code=status.HTTP_303_SEE_OTHER)
    # Allowlist gate: only emails added under Users may sign in.
    username = database.user_for_email(email)
    if username is None:
        return RedirectResponse(url="/?auth_error=not_allowed", status_code=status.HTTP_303_SEE_OTHER)
    # Refresh the profile photo on every sign-in, so a new Google photo shows up.
    database.set_picture_url(username, google_picture_url(userinfo))
    session_token = token_urlsafe(32)
    sessions[session_token] = username
    response = RedirectResponse(url="/", status_code=status.HTTP_303_SEE_OTHER)
    response.set_cookie(
        "session",
        session_token,
        httponly=True,
        samesite="lax",
        secure=COOKIE_SECURE,
        max_age=86400,
    )
    return response


@app.get("/api/hello")
def read_hello() -> dict[str, str]:
    return {"message": "Hello, world!"}


@app.get("/health")
def read_health() -> dict[str, str]:
    return {"status": "ok"}


# User administration (the Google sign-in allowlist) is admin-only.
@app.get("/api/users")
def list_users(session: str | None = Cookie(default=None)) -> list[dict]:
    require_admin(session)
    return database.list_users()


@app.post("/api/users", status_code=201)
def create_user(
    payload: UserCreateRequest,
    session: str | None = Cookie(default=None),
) -> list[dict]:
    require_admin(session)
    email = payload.email.strip().lower()
    if not email or "@" not in email:
        raise HTTPException(status_code=422, detail="A valid email is required")
    nickname = clean_nickname(payload.nickname)
    user_id = f"user-{token_urlsafe(12)}"
    try:
        database.create_allowlisted_user(user_id, email, payload.role, nickname, payload.language)
    except ValueError as error:
        raise HTTPException(status_code=409, detail=str(error)) from error
    return database.list_users()


@app.patch("/api/users/{user_id}")
def update_user(
    user_id: str,
    payload: UserUpdateRequest,
    session: str | None = Cookie(default=None),
) -> list[dict]:
    admin = require_admin(session)
    changes: dict[str, str | None] = {}
    if payload.role is not None:
        changes["role"] = payload.role
    if payload.nickname is not None:
        changes["nickname"] = clean_nickname(payload.nickname)
    if payload.language is not None:
        changes["language"] = payload.language
    try:
        database.update_user(user_id, changes, admin)
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error)) from error
    return database.list_users()


@app.delete("/api/users/{user_id}")
def delete_user(
    user_id: str,
    session: str | None = Cookie(default=None),
) -> list[dict]:
    require_admin(session)
    try:
        username = database.delete_user(user_id)
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error)) from error
    # Sign the deleted user out everywhere instead of leaving a dead session.
    revoke_sessions(username)
    return database.list_users()


@app.get("/api/boards")
def list_boards(session: str | None = Cookie(default=None)) -> list[dict]:
    username = require_session(session)
    return database.list_boards(username)


@app.post("/api/boards", status_code=201)
def create_board(
    payload: BoardCreateRequest,
    session: str | None = Cookie(default=None),
) -> dict:
    username = require_session(session)
    title = payload.title.strip()
    if not title:
        raise HTTPException(status_code=422, detail="Board title is required")
    board_id = f"board-{token_urlsafe(12)}"
    database.create_board(username, board_id, title)
    return database.get_board(username, board_id)


@app.get("/api/boards/{board_id}")
def read_board_by_id(
    board_id: str,
    session: str | None = Cookie(default=None),
) -> dict:
    username = require_session(session)
    try:
        return database.get_board(username, board_id)
    except ValueError as error:
        raise HTTPException(status_code=404, detail=str(error)) from error


@app.patch("/api/boards/{board_id}")
def rename_board(
    board_id: str,
    payload: BoardRenameRequest,
    session: str | None = Cookie(default=None),
) -> dict:
    username = require_session(session)
    title = payload.title.strip()
    if not title:
        raise HTTPException(status_code=422, detail="Board title is required")
    try:
        database.rename_board(username, board_id, title)
    except database.OwnerOnlyError as error:
        raise HTTPException(status_code=403, detail=str(error)) from error
    except ValueError as error:
        raise HTTPException(status_code=404, detail=str(error)) from error
    return database.get_board(username, board_id)


@app.delete("/api/boards/{board_id}")
def delete_board(
    board_id: str,
    session: str | None = Cookie(default=None),
) -> list[dict]:
    username = require_session(session)
    try:
        database.delete_board(username, board_id)
    except database.OwnerOnlyError as error:
        raise HTTPException(status_code=403, detail=str(error)) from error
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error)) from error
    return database.list_boards(username)


# Sharing: anyone who can open a board sees who has access; only the owner can
# share it or stop sharing it.
@app.get("/api/boards/{board_id}/members")
def list_board_members(
    board_id: str,
    session: str | None = Cookie(default=None),
) -> list[dict]:
    username = require_session(session)
    try:
        return database.list_board_members(username, board_id)
    except ValueError as error:
        raise HTTPException(status_code=404, detail=str(error)) from error


@app.post("/api/boards/{board_id}/members", status_code=201)
def share_board(
    board_id: str,
    payload: BoardShareRequest,
    session: str | None = Cookie(default=None),
) -> list[dict]:
    username = require_session(session)
    try:
        return database.share_board(username, board_id, payload.email)
    except database.OwnerOnlyError as error:
        raise HTTPException(status_code=403, detail=str(error)) from error
    except database.ShareError as error:
        raise RefusedError(422, error.code, str(error)) from error
    except ValueError as error:
        raise HTTPException(status_code=404, detail=str(error)) from error


@app.delete("/api/boards/{board_id}/members/{user_id}")
def unshare_board(
    board_id: str,
    user_id: str,
    session: str | None = Cookie(default=None),
) -> list[dict]:
    username = require_session(session)
    try:
        return database.unshare_board(username, board_id, user_id)
    except database.OwnerOnlyError as error:
        raise HTTPException(status_code=403, detail=str(error)) from error
    except ValueError as error:
        raise HTTPException(status_code=404, detail=str(error)) from error


# Labels: everyone who can open a board manages its labels. Each change returns
# the refreshed list.
@app.get("/api/boards/{board_id}/labels")
def list_labels(
    board_id: str,
    session: str | None = Cookie(default=None),
) -> list[dict]:
    username = require_session(session)
    try:
        return database.list_labels(username, board_id)
    except ValueError as error:
        raise HTTPException(status_code=404, detail=str(error)) from error


@app.post("/api/boards/{board_id}/labels", status_code=201)
def create_label(
    board_id: str,
    payload: LabelRequest,
    session: str | None = Cookie(default=None),
) -> list[dict]:
    username = require_session(session)
    name = payload.name.strip()
    if not name:
        raise HTTPException(status_code=422, detail="Label name is required")
    try:
        return database.create_label(username, board_id, name, payload.color)
    except database.LabelError as error:
        raise RefusedError(422, error.code, str(error)) from error
    except ValueError as error:
        raise HTTPException(status_code=404, detail=str(error)) from error


@app.patch("/api/boards/{board_id}/labels/{label_id}")
def update_label(
    board_id: str,
    label_id: str,
    payload: LabelRequest,
    session: str | None = Cookie(default=None),
) -> list[dict]:
    username = require_session(session)
    name = payload.name.strip()
    if not name:
        raise HTTPException(status_code=422, detail="Label name is required")
    try:
        return database.update_label(username, board_id, label_id, name, payload.color)
    except database.LabelError as error:
        raise RefusedError(422, error.code, str(error)) from error
    except ValueError as error:
        raise HTTPException(status_code=404, detail=str(error)) from error


@app.delete("/api/boards/{board_id}/labels/{label_id}")
def delete_label(
    board_id: str,
    label_id: str,
    session: str | None = Cookie(default=None),
) -> list[dict]:
    username = require_session(session)
    try:
        return database.delete_label(username, board_id, label_id)
    except ValueError as error:
        raise HTTPException(status_code=404, detail=str(error)) from error


@app.get("/api/board")
def read_board(session: str | None = Cookie(default=None)) -> dict:
    username = require_session(session)
    return database.get_board_for_user(username)


@app.post("/api/board/cards", status_code=201)
def add_board_card(
    payload: CardCreateRequest,
    session: str | None = Cookie(default=None),
) -> dict:
    username = require_session(session)
    title = payload.title.strip()
    if not title:
        raise HTTPException(status_code=422, detail="Card title is required")
    card_id = token_urlsafe(12)
    try:
        board_id = database.create_card(
            username,
            card_id,
            payload.columnId,
            title,
            payload.details.strip(),
            payload.labelIds,
            payload.targetDate,
        )
    except ValueError as error:
        raise HTTPException(status_code=404, detail=str(error)) from error
    return database.get_board(username, board_id)


@app.patch("/api/board/cards/{card_id}")
def edit_board_card(
    card_id: str,
    payload: CardUpdateRequest,
    session: str | None = Cookie(default=None),
) -> dict:
    username = require_session(session)
    title = payload.title.strip()
    if not title:
        raise HTTPException(status_code=422, detail="Card title is required")
    try:
        board_id = database.update_card(
            username,
            card_id,
            title,
            payload.details,
            payload.columnId,
            payload.labelIds,
            payload.targetDate if "targetDate" in payload.model_fields_set else database.KEEP,
        )
    except ValueError as error:
        raise HTTPException(status_code=404, detail=str(error)) from error
    return database.get_board(username, board_id)


@app.delete("/api/board/cards/{card_id}")
def remove_board_card(
    card_id: str,
    session: str | None = Cookie(default=None),
) -> dict:
    username = require_session(session)
    try:
        board_id = database.delete_card(username, card_id)
    except ValueError as error:
        raise HTTPException(status_code=404, detail=str(error)) from error
    return database.get_board(username, board_id)


@app.post("/api/board/cards/{card_id}/move")
def move_board_card(
    card_id: str,
    payload: CardMoveRequest,
    session: str | None = Cookie(default=None),
) -> dict:
    username = require_session(session)
    try:
        board_id = database.move_card(username, card_id, payload.columnId, payload.position)
    except ValueError as error:
        raise HTTPException(status_code=404, detail=str(error)) from error
    return database.get_board(username, board_id)


@app.post("/api/board/cards/{card_id}/complete")
def complete_board_card(
    card_id: str,
    session: str | None = Cookie(default=None),
) -> dict:
    username = require_session(session)
    try:
        board_id = database.complete_card(username, card_id)
    except ValueError as error:
        raise HTTPException(status_code=404, detail=str(error)) from error
    return database.get_board(username, board_id)


# Profile: your own email (fixed), Google photo, nickname, language, and the
# boards you can open with your role on each. Only the nickname and the language
# can be changed here.
class ProfileUpdateRequest(BaseModel):
    # An omitted field keeps its value; an empty nickname clears it.
    nickname: str | None = Field(default=None, max_length=NICKNAME_MAX_LENGTH)
    language: UserLanguage | None = None


# --- SAM's avatar ------------------------------------------------------------
# SAM's avatar is not in this public repo: it lives in a folder on the host,
# mounted read-only (a deploy copy from SAM's private store), and is served only
# to signed-in users. The UI falls back to a generic icon when it is missing.
SAM_AVATAR_DIR = Path(os.getenv("SAM_AVATAR_DIR", "/app/data/sam-avatar"))
# The moods there are files; a mood not listed here is a 404, so nothing a
# client sends ever becomes part of a path.
SAM_AVATAR_MOODS = ("happy",)
# Smallest first: the UI draws the avatar at most a few dozen pixels wide.
SAM_AVATAR_SIZES = ("256", "1024")


@app.get("/api/sam/avatar/{mood}")
def get_sam_avatar(mood: str, session: str | None = Cookie(default=None)) -> FileResponse:
    require_session(session)
    if mood not in SAM_AVATAR_MOODS:
        raise HTTPException(status_code=404, detail="Unknown mood")
    for size in SAM_AVATAR_SIZES:
        path = SAM_AVATAR_DIR / f"sam-{mood}-{size}.webp"
        if path.is_file():
            # private: kept by the signed-in browser only, never by a shared
            # cache such as Cloudflare's.
            return FileResponse(
                path,
                media_type="image/webp",
                headers={"X-Content-Type-Options": "nosniff", "Cache-Control": "private, max-age=86400"},
            )
    raise HTTPException(status_code=404, detail="Avatar not found")


@app.get("/api/profile")
def get_profile(session: str | None = Cookie(default=None)) -> dict:
    username = require_session(session)
    try:
        return database.get_profile(username)
    except ValueError as error:
        raise HTTPException(status_code=404, detail=str(error)) from error


@app.patch("/api/profile")
def update_profile(payload: ProfileUpdateRequest, session: str | None = Cookie(default=None)) -> dict:
    username = require_session(session)
    changes: dict[str, str | None] = {}
    if payload.nickname is not None:
        changes["nickname"] = clean_nickname(payload.nickname)
    if payload.language is not None:
        changes["language"] = payload.language
    try:
        return database.update_profile(username, changes)
    except ValueError as error:
        raise HTTPException(status_code=404, detail=str(error)) from error


# Messages: everyone who can open the board posts on its cards; only a message's
# author edits or deletes it. Each change returns the card's refreshed thread.
def _message_body(payload: CardMessageRequest) -> str:
    body = payload.body.strip()
    if not body:
        raise HTTPException(status_code=422, detail="Message is required")
    return body


@app.get("/api/board/cards/{card_id}/messages")
def list_card_messages(
    card_id: str,
    session: str | None = Cookie(default=None),
) -> list[dict]:
    username = require_session(session)
    try:
        return database.list_card_messages(username, card_id)
    except ValueError as error:
        raise HTTPException(status_code=404, detail=str(error)) from error


@app.post("/api/board/cards/{card_id}/messages", status_code=201)
def add_card_message(
    card_id: str,
    payload: CardMessageRequest,
    session: str | None = Cookie(default=None),
) -> list[dict]:
    username = require_session(session)
    body = _message_body(payload)
    try:
        return database.add_card_message(username, card_id, body)
    except ValueError as error:
        raise HTTPException(status_code=404, detail=str(error)) from error


@app.patch("/api/board/cards/{card_id}/messages/{message_id}")
def edit_card_message(
    card_id: str,
    message_id: str,
    payload: CardMessageRequest,
    session: str | None = Cookie(default=None),
) -> list[dict]:
    username = require_session(session)
    body = _message_body(payload)
    try:
        return database.edit_card_message(username, card_id, message_id, body)
    except database.NotAuthorError as error:
        raise HTTPException(status_code=403, detail=str(error)) from error
    except ValueError as error:
        raise HTTPException(status_code=404, detail=str(error)) from error


@app.delete("/api/board/cards/{card_id}/messages/{message_id}")
def delete_card_message(
    card_id: str,
    message_id: str,
    session: str | None = Cookie(default=None),
) -> list[dict]:
    username = require_session(session)
    try:
        return database.delete_card_message(username, card_id, message_id)
    except database.NotAuthorError as error:
        raise HTTPException(status_code=403, detail=str(error)) from error
    except ValueError as error:
        raise HTTPException(status_code=404, detail=str(error)) from error


# Files: everyone who can open the board attaches them to its cards; a file's
# uploader or the board's owner deletes it. Each change returns the card's
# refreshed file list. The type comes from the file's bytes, never its name.
def _attachment_filename(name: str | None) -> str:
    """The uploaded name without any folders or control characters, at most 255
    characters (keeping its extension)."""
    name = (name or "").replace("\\", "/").rsplit("/", 1)[-1]
    name = "".join(char for char in name if char.isprintable()).strip() or "file"
    if len(name) > 255:
        stem, dot, extension = name.rpartition(".")
        if dot and len(extension) <= 10:
            name = stem[: 254 - len(extension)] + dot + extension
        else:
            name = name[:255]
    return name


@app.get("/api/board/cards/{card_id}/attachments")
def list_card_attachments(
    card_id: str,
    session: str | None = Cookie(default=None),
) -> list[dict]:
    username = require_session(session)
    try:
        return database.list_card_attachments(username, card_id)
    except ValueError as error:
        raise HTTPException(status_code=404, detail=str(error)) from error


@app.post("/api/board/cards/{card_id}/attachments", status_code=201)
def add_card_attachment(
    card_id: str,
    file: UploadFile = File(...),
    session: str | None = Cookie(default=None),
) -> list[dict]:
    username = require_session(session)
    data = file.file.read(attachments.ATTACHMENT_MAX_BYTES + 1)
    if len(data) > attachments.ATTACHMENT_MAX_BYTES:
        raise RefusedError(413, "file_too_big", "Files can be at most 10 MB")
    content_type = attachments.sniff_content_type(data)
    if content_type is None:
        raise RefusedError(
            415, "file_type", f"Only {attachments.ALLOWED_TYPES} files can be attached"
        )
    try:
        return database.add_card_attachment(
            username, card_id, _attachment_filename(file.filename), content_type, data
        )
    except database.AttachmentLimitError as error:
        raise RefusedError(409, "card_full", str(error)) from error
    except ValueError as error:
        raise HTTPException(status_code=404, detail=str(error)) from error


@app.get("/api/board/cards/{card_id}/attachments/{attachment_id}")
def get_card_attachment(
    card_id: str,
    attachment_id: str,
    download: bool = False,
    session: str | None = Cookie(default=None),
) -> FileResponse:
    username = require_session(session)
    try:
        attachment = database.get_card_attachment(username, card_id, attachment_id)
    except ValueError as error:
        raise HTTPException(status_code=404, detail=str(error)) from error
    # The id was just found in the database, so it is one the server generated.
    path = attachments.path_for(attachment_id)
    if not path.is_file():
        raise HTTPException(status_code=404, detail="File not found")
    return FileResponse(
        path,
        media_type=attachment["content_type"],
        filename=attachment["filename"],
        content_disposition_type="attachment" if download else "inline",
        headers={"X-Content-Type-Options": "nosniff", "Cache-Control": "private, max-age=3600"},
    )


@app.delete("/api/board/cards/{card_id}/attachments/{attachment_id}")
def delete_card_attachment(
    card_id: str,
    attachment_id: str,
    session: str | None = Cookie(default=None),
) -> list[dict]:
    username = require_session(session)
    try:
        return database.delete_card_attachment(username, card_id, attachment_id)
    except database.NotAuthorError as error:
        raise HTTPException(status_code=403, detail=str(error)) from error
    except ValueError as error:
        raise HTTPException(status_code=404, detail=str(error)) from error


class FrontendFiles(StaticFiles):
    """Serves the static export with cache headers that survive a redeploy.

    Files under _next/static/ have the build hash in their names, so browsers may
    keep them for good. Everything else (index.html above all) keeps its name
    across builds, so browsers must revalidate it; otherwise a cached page asks
    for hashed files the new build no longer has.
    """

    async def get_response(self, path: str, scope) -> Response:
        response = await super().get_response(path, scope)
        if path.startswith("_next/static/"):
            response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
        else:
            response.headers["Cache-Control"] = "no-cache"
        return response


frontend_directory = Path(__file__).resolve().parents[2] / "frontend"
app.mount("/", FrontendFiles(directory=frontend_directory, html=True), name="frontend")
