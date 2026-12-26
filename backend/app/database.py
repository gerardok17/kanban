import os
from contextlib import contextmanager
from datetime import date, datetime, timezone
from secrets import token_urlsafe
from typing import Any, Iterator

import pymysql
from pymysql.connections import Connection
from pymysql.cursors import DictCursor

from . import attachments


DB_CONFIG: dict[str, Any] = {
    "host": os.getenv("MYSQL_HOST", "127.0.0.1"),
    "port": int(os.getenv("MYSQL_PORT", "3306")),
    "user": os.getenv("MYSQL_USER", "root"),
    "password": os.getenv("MYSQL_PASSWORD", ""),
    "database": os.getenv("MYSQL_DATABASE", "kanbanpmdb"),
    "charset": "utf8mb4",
    "cursorclass": DictCursor,
    "autocommit": False,
}

# Bootstrap allowlist email for the seed user, read from the environment so the
# public repo never carries credentials. The app is Google-only, so a seed user
# only makes sense with an allowlist email; unset means no user is seeded (and no
# default, previously guessable, account ever ships).
SEED_EMAIL = os.getenv("SEED_EMAIL", "").strip()

# App-level roles (who administers users) — separate from any future per-board
# permissions.
USER_ROLES = ("admin", "user")


class OwnerOnlyError(Exception):
    """The user can open the board, but only its owner may do this."""


class ShareError(Exception):
    """A share request that cannot be applied. `code` tells the app why, so it can
    explain it in the user's language."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code


class LabelError(Exception):
    """A label change that cannot be applied; `code` as in ShareError."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code


class NotAuthorError(Exception):
    """Only a message's author may edit or delete it; only a file's uploader or
    the board's owner may delete a file."""


class AttachmentLimitError(Exception):
    """The card already has as many files as it may."""


# Label colors, in the order labels are listed. A board uses each color once,
# so it has at most eight labels. Only the key is stored; the UI owns the hex.
LABEL_COLORS = ("blue", "green", "yellow", "red", "gray", "purple", "pink", "orange")

# The columns of every board. Their names are fixed: boards show these, matched by
# id, whatever title is stored (older boards could rename them). The UI hides Review.
DEFAULT_COLUMNS = [
    ("col-backlog", "Idea", 0),
    ("col-discovery", "To Do", 1),
    ("col-progress", "In Progress", 2),
    ("col-review", "Review", 3),
    ("col-done", "Done", 4),
]


def column_title(column_id: str, stored_title: str) -> str:
    """The fixed name of a column. Ids are `<board id>-col-done`, or the bare
    `col-done` on the original starter board."""
    for key, title, _ in DEFAULT_COLUMNS:
        if column_id == key or column_id.endswith(f"-{key}"):
            return title
    return stored_title


SCHEMA_STATEMENTS = [
    """
    CREATE TABLE IF NOT EXISTS schema_migrations (
        version INT PRIMARY KEY,
        applied_at DATETIME NOT NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    """,
    """
    CREATE TABLE IF NOT EXISTS users (
        id VARCHAR(64) PRIMARY KEY,
        username VARCHAR(120) NOT NULL UNIQUE,
        password_hash VARCHAR(255) NOT NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    """,
    """
    CREATE TABLE IF NOT EXISTS boards (
        id VARCHAR(64) PRIMARY KEY,
        user_id VARCHAR(64) NOT NULL,
        title VARCHAR(200) NOT NULL,
        position INT NOT NULL DEFAULT 0,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        INDEX idx_boards_user (user_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    """,
    """
    CREATE TABLE IF NOT EXISTS `columns` (
        id VARCHAR(64) PRIMARY KEY,
        board_id VARCHAR(64) NOT NULL,
        title VARCHAR(200) NOT NULL,
        position INT NOT NULL,
        FOREIGN KEY (board_id) REFERENCES boards(id) ON DELETE CASCADE,
        UNIQUE KEY uq_columns_board_pos (board_id, position)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    """,
    """
    CREATE TABLE IF NOT EXISTS cards (
        id VARCHAR(64) PRIMARY KEY,
        board_id VARCHAR(64) NOT NULL,
        title VARCHAR(300) NOT NULL,
        details TEXT,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (board_id) REFERENCES boards(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    """,
    """
    CREATE TABLE IF NOT EXISTS card_positions (
        board_id VARCHAR(64) NOT NULL,
        column_id VARCHAR(64) NOT NULL,
        card_id VARCHAR(64) NOT NULL UNIQUE,
        position INT NOT NULL,
        PRIMARY KEY (board_id, card_id),
        FOREIGN KEY (board_id) REFERENCES boards(id) ON DELETE CASCADE,
        FOREIGN KEY (column_id) REFERENCES `columns`(id) ON DELETE CASCADE,
        FOREIGN KEY (card_id) REFERENCES cards(id) ON DELETE CASCADE,
        UNIQUE KEY uq_cardpos_col_pos (column_id, position),
        UNIQUE KEY uq_cardpos_col_card (column_id, card_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    """,
    # Migration v2: a completed card is archived off the board. `completed_at`
    # NULL means active; a timestamp means completed (and its card_positions row
    # is removed so it no longer appears in any column).
    """
    ALTER TABLE cards ADD COLUMN IF NOT EXISTS completed_at DATETIME NULL
    """,
    # Migration v3: move toward "Sign in with Google" (OIDC). `email` is the
    # allowlist key for Google login; `password_hash` becomes nullable so a
    # future google-only user can exist without a local password. Additive and
    # backward-compatible — the existing password login keeps working.
    """
    ALTER TABLE users ADD COLUMN IF NOT EXISTS email VARCHAR(255) NULL
    """,
    """
    ALTER TABLE users MODIFY password_hash VARCHAR(255) NULL
    """,
    """
    ALTER TABLE users ADD UNIQUE INDEX IF NOT EXISTS uq_users_email (email)
    """,
    # Migration v4: app-level roles. `admin` manages users; `user` only uses the
    # boards. Existing and new users default to `user`; the first user is made
    # an admin on every startup (see initialize_database).
    """
    ALTER TABLE users ADD COLUMN IF NOT EXISTS role VARCHAR(16) NOT NULL DEFAULT 'user'
    """,
    # Migration v5: shared boards. `boards.user_id` stays the one owner; this
    # table only lists the other users a board is shared with.
    """
    CREATE TABLE IF NOT EXISTS board_shares (
        board_id VARCHAR(64) NOT NULL,
        user_id VARCHAR(64) NOT NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (board_id, user_id),
        FOREIGN KEY (board_id) REFERENCES boards(id) ON DELETE CASCADE,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        INDEX idx_board_shares_user (user_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    """,
    # Migration v6: who created each card. NULL once that user is deleted (the
    # card stays on its board). Existing cards are backfilled once, in
    # initialize_database.
    """
    ALTER TABLE cards ADD COLUMN IF NOT EXISTS created_by VARCHAR(64) NULL
    """,
    """
    ALTER TABLE cards ADD CONSTRAINT fk_cards_created_by FOREIGN KEY IF NOT EXISTS (created_by)
        REFERENCES users(id) ON DELETE SET NULL
    """,
    # Migration v7: labels. Each board has its own; a color is used at most once
    # per board. `card_labels` holds which labels each card carries.
    """
    CREATE TABLE IF NOT EXISTS labels (
        id VARCHAR(64) PRIMARY KEY,
        board_id VARCHAR(64) NOT NULL,
        name VARCHAR(64) NOT NULL,
        color VARCHAR(16) NOT NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (board_id) REFERENCES boards(id) ON DELETE CASCADE,
        UNIQUE KEY uq_labels_board_color (board_id, color)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    """,
    """
    CREATE TABLE IF NOT EXISTS card_labels (
        card_id VARCHAR(64) NOT NULL,
        label_id VARCHAR(64) NOT NULL,
        PRIMARY KEY (card_id, label_id),
        FOREIGN KEY (card_id) REFERENCES cards(id) ON DELETE CASCADE,
        FOREIGN KEY (label_id) REFERENCES labels(id) ON DELETE CASCADE,
        INDEX idx_card_labels_label (label_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    """,
    # Migration v8: messages on a card, by any user who can open its board.
    # `user_id` is NULL once the author is deleted (the message stays);
    # `edited_at` is NULL until the author edits it. Microsecond timestamps keep
    # the thread in order when two messages land in the same second.
    """
    CREATE TABLE IF NOT EXISTS card_messages (
        id VARCHAR(64) PRIMARY KEY,
        card_id VARCHAR(64) NOT NULL,
        user_id VARCHAR(64) NULL,
        body TEXT NOT NULL,
        created_at DATETIME(6) NOT NULL,
        edited_at DATETIME(6) NULL,
        FOREIGN KEY (card_id) REFERENCES cards(id) ON DELETE CASCADE,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL,
        INDEX idx_card_messages_card (card_id, created_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    """,
    # Migration v9: files attached to a card. The bytes live on disk, named by
    # `id` (see attachments.py); this row is their metadata. `user_id` is NULL
    # once the uploader is deleted (the file stays). The row goes with its card,
    # and the code that deletes cards removes their files from disk.
    """
    CREATE TABLE IF NOT EXISTS card_attachments (
        id VARCHAR(64) PRIMARY KEY,
        card_id VARCHAR(64) NOT NULL,
        user_id VARCHAR(64) NULL,
        filename VARCHAR(255) NOT NULL,
        content_type VARCHAR(64) NOT NULL,
        size INT UNSIGNED NOT NULL,
        created_at DATETIME(6) NOT NULL,
        FOREIGN KEY (card_id) REFERENCES cards(id) ON DELETE CASCADE,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL,
        INDEX idx_card_attachments_card (card_id, created_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    """,
    # Migration v10: profiles. `nickname` is what the app shows instead of the
    # email once a user sets it (NULL until then); `picture_url` is the Google
    # profile photo, refreshed on every sign-in (NULL when Google sends none).
    """
    ALTER TABLE users ADD COLUMN IF NOT EXISTS nickname VARCHAR(32) NULL
    """,
    """
    ALTER TABLE users ADD COLUMN IF NOT EXISTS picture_url VARCHAR(1024) NULL
    """,
    # Migration v11: a card's optional target date. A calendar date with no time
    # and no time zone: the browser compares it with the viewer's own today.
    # NULL means the card has none.
    """
    ALTER TABLE cards ADD COLUMN IF NOT EXISTS target_date DATE NULL
    """,
    # Migration v12: the language the app shows each user, as an ISO 639-1 code:
    # "en" or "es". Everyone starts in English, existing users included.
    """
    ALTER TABLE users ADD COLUMN IF NOT EXISTS language VARCHAR(8) NOT NULL DEFAULT 'en'
    """,
]


def utc_now() -> datetime:
    """Naive UTC datetime, stored directly in DATETIME columns."""
    return datetime.now(timezone.utc).replace(tzinfo=None)


def iso_utc(value: datetime | None) -> str | None:
    """ISO string for a stored (naive UTC) DATETIME. The explicit offset matters:
    browsers read an ISO string without one as local time."""
    return value.replace(tzinfo=timezone.utc).isoformat() if value else None


@contextmanager
def connect() -> Iterator[Connection]:
    connection = pymysql.connect(**DB_CONFIG)
    try:
        yield connection
        connection.commit()
    except Exception:
        connection.rollback()
        raise
    finally:
        connection.close()


def _one(connection: Connection, sql: str, params: tuple = ()) -> dict[str, Any] | None:
    with connection.cursor() as cursor:
        cursor.execute(sql, params)
        return cursor.fetchone()


def _all(connection: Connection, sql: str, params: tuple = ()) -> list[dict[str, Any]]:
    with connection.cursor() as cursor:
        cursor.execute(sql, params)
        return list(cursor.fetchall())


def _exec(connection: Connection, sql: str, params: tuple = ()) -> int:
    with connection.cursor() as cursor:
        cursor.execute(sql, params)
        return cursor.rowcount


def initialize_database() -> None:
    with connect() as connection:
        for statement in SCHEMA_STATEMENTS:
            _exec(connection, statement)
        _exec(
            connection,
            "INSERT IGNORE INTO schema_migrations(version, applied_at) VALUES (1, %s)",
            (utc_now(),),
        )
        _exec(
            connection,
            "INSERT IGNORE INTO schema_migrations(version, applied_at) VALUES (2, %s)",
            (utc_now(),),
        )
        _exec(
            connection,
            "INSERT IGNORE INTO schema_migrations(version, applied_at) VALUES (3, %s)",
            (utc_now(),),
        )
        _exec(
            connection,
            "INSERT IGNORE INTO schema_migrations(version, applied_at) VALUES (4, %s)",
            (utc_now(),),
        )
        _exec(
            connection,
            "INSERT IGNORE INTO schema_migrations(version, applied_at) VALUES (5, %s)",
            (utc_now(),),
        )
        # v6 credits existing cards to their board's owner, the only one who could
        # add cards before boards were shared. It runs once: afterwards a NULL
        # creator means that user was deleted, so it must never be refilled.
        if _one(connection, "SELECT version FROM schema_migrations WHERE version = 6") is None:
            _exec(
                connection,
                """
                UPDATE cards JOIN boards ON boards.id = cards.board_id
                SET cards.created_by = boards.user_id
                WHERE cards.created_by IS NULL
                """,
            )
            _exec(
                connection,
                "INSERT INTO schema_migrations(version, applied_at) VALUES (6, %s)",
                (utc_now(),),
            )
        _exec(
            connection,
            "INSERT IGNORE INTO schema_migrations(version, applied_at) VALUES (7, %s)",
            (utc_now(),),
        )
        _exec(
            connection,
            "INSERT IGNORE INTO schema_migrations(version, applied_at) VALUES (8, %s)",
            (utc_now(),),
        )
        _exec(
            connection,
            "INSERT IGNORE INTO schema_migrations(version, applied_at) VALUES (9, %s)",
            (utc_now(),),
        )
        _exec(
            connection,
            "INSERT IGNORE INTO schema_migrations(version, applied_at) VALUES (10, %s)",
            (utc_now(),),
        )
        _exec(
            connection,
            "INSERT IGNORE INTO schema_migrations(version, applied_at) VALUES (11, %s)",
            (utc_now(),),
        )
        _exec(
            connection,
            "INSERT IGNORE INTO schema_migrations(version, applied_at) VALUES (12, %s)",
            (utc_now(),),
        )
        # Seed a single Google-only owner, keyed on the allowlist email. No user
        # is seeded without SEED_EMAIL, so the public repo never ships a default
        # (previously guessable) account. Keyed on email — not a username — so an
        # already-seeded database (e.g. production) is recognised and never
        # re-seeded, and no local password is ever created.
        if SEED_EMAIL:
            existing = _one(
                connection,
                "SELECT id FROM users WHERE LOWER(email) = %s",
                (SEED_EMAIL.lower(),),
            )
            if existing is None:
                _seed_initial(connection, SEED_EMAIL)
        # The first user is the owner: always an admin (restored here on every
        # start, so the owner can never be locked out) and never deletable.
        first_user_id = _first_user_id(connection)
        if first_user_id is not None:
            _exec(connection, "UPDATE users SET role = 'admin' WHERE id = %s", (first_user_id,))


def _seed_initial(connection: Connection, email: str) -> None:
    """Seed the first owner as a Google-only user (no local password) plus an
    empty starter board — mirrors create_allowlisted_user for the bootstrap user."""
    now = utc_now()
    normalized = email.strip().lower()
    user_id = f"user-{token_urlsafe(12)}"
    _exec(
        connection,
        "INSERT INTO users(id, username, password_hash, email, created_at) VALUES (%s, %s, NULL, %s, %s)",
        (user_id, normalized, normalized, now),
    )
    board_id = f"board-{token_urlsafe(12)}"
    _exec(
        connection,
        "INSERT INTO boards(id, user_id, title, position, created_at, updated_at) VALUES (%s, %s, %s, %s, %s, %s)",
        (board_id, user_id, "My Board", 0, now, now),
    )
    with connection.cursor() as cursor:
        cursor.executemany(
            "INSERT INTO `columns`(id, board_id, title, position) VALUES (%s, %s, %s, %s)",
            [
                (f"{board_id}-{col_id}", board_id, col_title, col_pos)
                for col_id, col_title, col_pos in DEFAULT_COLUMNS
            ],
        )


def list_users() -> list[dict[str, Any]]:
    # Ordered by creation so the row index is stable and the seed user is always
    # first (row 1) — the UI shows the index instead of the DB id, and the first
    # user is protected from deletion.
    with connect() as connection:
        users = _all(
            connection,
            "SELECT id, username, email, nickname, role, language, created_at FROM users ORDER BY created_at, username",
        )
    return [
        {
            "id": user["id"],
            "username": user["username"],
            "email": user["email"],
            "nickname": user["nickname"],
            "role": user["role"],
            "language": user["language"],
            "created_at": iso_utc(user["created_at"]),
        }
        for user in users
    ]


def _first_user_id(connection: Connection) -> str | None:
    """The oldest user — protected from deletion (matches the UI's first row)."""
    row = _one(
        connection,
        "SELECT id FROM users ORDER BY created_at, username LIMIT 1",
    )
    return row["id"] if row else None


def user_for_email(email: str) -> str | None:
    """Username for an allowlisted email (case-insensitive), or None if the email
    is not on the allowlist. Backs the Google (OIDC) sign-in check."""
    normalized = email.strip().lower()
    if not normalized:
        return None
    with connect() as connection:
        row = _one(
            connection,
            "SELECT username FROM users WHERE LOWER(email) = %s",
            (normalized,),
        )
    return row["username"] if row else None


def role_for_username(username: str) -> str | None:
    """The app role of a signed-in username, or None if the user no longer exists."""
    with connect() as connection:
        row = _one(connection, "SELECT role FROM users WHERE username = %s", (username,))
    return row["role"] if row else None


# --- Profile ---------------------------------------------------------------
# A user's own details: the email they sign in with (fixed), the Google photo
# (refreshed on every sign-in), and a nickname shown instead of the email.


def account_for_username(username: str) -> dict[str, Any] | None:
    """What the header needs about the signed-in user, or None if they no longer exist."""
    with connect() as connection:
        row = _one(
            connection,
            "SELECT email, nickname, picture_url, role, language FROM users WHERE username = %s",
            (username,),
        )
    if row is None:
        return None
    return {
        "email": row["email"],
        "nickname": row["nickname"],
        "pictureUrl": row["picture_url"],
        "role": row["role"],
        "language": row["language"],
    }


def set_picture_url(username: str, picture_url: str | None) -> None:
    with connect() as connection:
        _exec(
            connection,
            "UPDATE users SET picture_url = %s WHERE username = %s",
            (picture_url, username),
        )


def get_profile(username: str) -> dict[str, Any]:
    account = account_for_username(username)
    if account is None:
        raise ValueError("User not found")
    return {**account, "boards": list_boards(username)}


def update_profile(username: str, changes: dict[str, str | None]) -> dict[str, Any]:
    """Apply a user's changes to their own profile: `nickname`, `language`, or both."""
    with connect() as connection:
        if "nickname" in changes:
            _exec(
                connection,
                "UPDATE users SET nickname = %s WHERE username = %s",
                (changes["nickname"], username),
            )
        if "language" in changes:
            _exec(
                connection,
                "UPDATE users SET language = %s WHERE username = %s",
                (changes["language"], username),
            )
    return get_profile(username)


def create_allowlisted_user(
    user_id: str,
    email: str,
    role: str = "user",
    nickname: str | None = None,
    language: str = "en",
) -> None:
    """Add an email to the allowlist. The user signs in with Google only, so no
    password is stored; username mirrors the email so board ownership works, and
    a starter board is created just like the seed user."""
    normalized = email.strip().lower()
    with connect() as connection:
        existing = _one(
            connection,
            "SELECT id FROM users WHERE LOWER(email) = %s OR username = %s",
            (normalized, normalized),
        )
        if existing is not None:
            raise ValueError("Email already exists")
        now = utc_now()
        _exec(
            connection,
            "INSERT INTO users(id, username, password_hash, email, nickname, role, language, created_at) "
            "VALUES (%s, %s, NULL, %s, %s, %s, %s, %s)",
            (user_id, normalized, normalized, nickname, role, language, now),
        )
        board_id = f"board-{token_urlsafe(12)}"
        _exec(
            connection,
            "INSERT INTO boards(id, user_id, title, position, created_at, updated_at) VALUES (%s, %s, %s, %s, %s, %s)",
            (board_id, user_id, "My Board", 0, now, now),
        )
        with connection.cursor() as cursor:
            cursor.executemany(
                "INSERT INTO `columns`(id, board_id, title, position) VALUES (%s, %s, %s, %s)",
                [
                    (f"{board_id}-{col_id}", board_id, col_title, col_pos)
                    for col_id, col_title, col_pos in DEFAULT_COLUMNS
                ],
            )


def update_user(user_id: str, changes: dict[str, str | None], admin_username: str) -> None:
    """Apply an admin's changes to a user: any of `role`, `nickname`, and
    `language`. Either all of them are saved or none."""
    with connect() as connection:
        target = _one(connection, "SELECT id, username FROM users WHERE id = %s", (user_id,))
        if target is None:
            raise ValueError("User not found")
        if "role" in changes:
            if changes["role"] != "admin":
                if user_id == _first_user_id(connection):
                    raise ValueError("The first user is always an admin")
                if target["username"] == admin_username:
                    raise ValueError("You cannot remove your own admin role")
            _exec(connection, "UPDATE users SET role = %s WHERE id = %s", (changes["role"], user_id))
        if "nickname" in changes:
            _exec(
                connection,
                "UPDATE users SET nickname = %s WHERE id = %s",
                (changes["nickname"], user_id),
            )
        if "language" in changes:
            _exec(
                connection,
                "UPDATE users SET language = %s WHERE id = %s",
                (changes["language"], user_id),
            )


def delete_user(user_id: str) -> str:
    """Delete a user and return their username (so their sessions can be revoked)."""
    with connect() as connection:
        target = _one(connection, "SELECT id, username FROM users WHERE id = %s", (user_id,))
        if target is None:
            raise ValueError("User not found")
        if user_id == _first_user_id(connection):
            raise ValueError("The first user cannot be deleted")
        # Boards (and their columns/cards) cascade-delete via the FK; the files
        # on those cards are removed from disk once that is committed.
        files = _attachment_ids(
            connection,
            "cards.board_id IN (SELECT id FROM boards WHERE user_id = %s)",
            (user_id,),
        )
        _exec(connection, "DELETE FROM users WHERE id = %s", (user_id,))
    attachments.remove(files)
    return target["username"]


# --- Access helpers --------------------------------------------------------
# Every read and mutation resolves the affected board from the target entity and
# confirms the signed-in user may open it, so client-supplied IDs are never
# trusted. A user may open a board they own or one shared with them; only the
# owner may share it, rename it, or delete it.

# SQL predicate over a joined `boards` row and the signed-in `users` row.
_CAN_OPEN_BOARD = """(
    boards.user_id = users.id
    OR EXISTS (
        SELECT 1 FROM board_shares
        WHERE board_shares.board_id = boards.id AND board_shares.user_id = users.id
    )
)"""


def _user_id(connection: Connection, username: str) -> str:
    row = _one(connection, "SELECT id FROM users WHERE username = %s", (username,))
    if row is None:
        raise ValueError("User not found")
    return row["id"]


def board_id_for_user(connection: Connection, username: str) -> str:
    """The user's first board — backs the legacy GET /api/board default."""
    board = _one(
        connection,
        """
        SELECT boards.id FROM boards
        JOIN users ON users.id = boards.user_id
        WHERE users.username = %s
        ORDER BY boards.position, boards.created_at
        LIMIT 1
        """,
        (username,),
    )
    if board is None:
        raise ValueError("Board not found")
    return board["id"]


def _is_board_owner(connection: Connection, username: str, board_id: str) -> bool:
    """Whether the user owns the board; raises ValueError if they cannot open it."""
    row = _one(
        connection,
        f"""
        SELECT boards.user_id = users.id AS is_owner FROM boards
        JOIN users ON users.username = %s
        WHERE boards.id = %s AND {_CAN_OPEN_BOARD}
        """,
        (username, board_id),
    )
    if row is None:
        raise ValueError("Board not found")
    return bool(row["is_owner"])


def _assert_board_access(connection: Connection, username: str, board_id: str) -> None:
    _is_board_owner(connection, username, board_id)


def _assert_board_owner(connection: Connection, username: str, board_id: str) -> None:
    if not _is_board_owner(connection, username, board_id):
        raise OwnerOnlyError("Only the board's owner can do that")


def _board_id_for_column(connection: Connection, username: str, column_id: str) -> str:
    row = _one(
        connection,
        f"""
        SELECT `columns`.board_id FROM `columns`
        JOIN boards ON boards.id = `columns`.board_id
        JOIN users ON users.username = %s
        WHERE `columns`.id = %s AND {_CAN_OPEN_BOARD}
        """,
        (username, column_id),
    )
    if row is None:
        raise ValueError("Column not found")
    return row["board_id"]


def _board_id_for_card(connection: Connection, username: str, card_id: str) -> str:
    row = _one(
        connection,
        f"""
        SELECT cards.board_id FROM cards
        JOIN boards ON boards.id = cards.board_id
        JOIN users ON users.username = %s
        WHERE cards.id = %s AND {_CAN_OPEN_BOARD}
        """,
        (username, card_id),
    )
    if row is None:
        raise ValueError("Card not found")
    return row["board_id"]


# --- Board CRUD ------------------------------------------------------------


def list_boards(username: str) -> list[dict[str, Any]]:
    """The boards the user can open: their own first, then those shared with them."""
    with connect() as connection:
        boards = _all(
            connection,
            f"""
            SELECT boards.id, boards.title, boards.position,
                boards.user_id = users.id AS is_owner,
                COALESCE(owners.email, owners.username) AS owner_email,
                owners.nickname AS owner_nickname
            FROM boards
            JOIN users ON users.username = %s
            JOIN users AS owners ON owners.id = boards.user_id
            WHERE {_CAN_OPEN_BOARD}
            ORDER BY is_owner DESC, boards.position, boards.created_at
            """,
            (username,),
        )
    return [
        {
            "id": b["id"],
            "title": b["title"],
            "position": b["position"],
            "isOwner": bool(b["is_owner"]),
            "ownerEmail": b["owner_email"],
            "ownerNickname": b["owner_nickname"],
        }
        for b in boards
    ]


def create_board(username: str, board_id: str, title: str) -> str:
    with connect() as connection:
        user_id = _user_id(connection, username)
        now = utc_now()
        next_position = _one(
            connection,
            "SELECT COALESCE(MAX(position) + 1, 0) AS position FROM boards WHERE user_id = %s",
            (user_id,),
        )["position"]
        _exec(
            connection,
            "INSERT INTO boards(id, user_id, title, position, created_at, updated_at) VALUES (%s, %s, %s, %s, %s, %s)",
            (board_id, user_id, title, next_position, now, now),
        )
        with connection.cursor() as cursor:
            cursor.executemany(
                "INSERT INTO `columns`(id, board_id, title, position) VALUES (%s, %s, %s, %s)",
                [
                    (f"{board_id}-{col_id}", board_id, col_title, col_pos)
                    for col_id, col_title, col_pos in DEFAULT_COLUMNS
                ],
            )
    return board_id


def rename_board(username: str, board_id: str, title: str) -> None:
    with connect() as connection:
        _assert_board_owner(connection, username, board_id)
        _exec(
            connection,
            "UPDATE boards SET title = %s, updated_at = %s WHERE id = %s",
            (title, utc_now(), board_id),
        )


def delete_board(username: str, board_id: str) -> None:
    with connect() as connection:
        _assert_board_owner(connection, username, board_id)
        # Only an empty board can go; its completed (archived) cards go with it.
        active_cards = _one(
            connection,
            "SELECT COUNT(*) AS count FROM cards WHERE board_id = %s AND completed_at IS NULL",
            (board_id,),
        )["count"]
        if active_cards:
            raise ValueError("Only a board without cards can be deleted")
        remaining = _one(
            connection,
            """
            SELECT COUNT(*) AS count FROM boards
            JOIN users ON users.id = boards.user_id
            WHERE users.username = %s
            """,
            (username,),
        )["count"]
        if remaining <= 1:
            raise ValueError("Cannot delete the only board")
        files = _attachment_ids(connection, "cards.board_id = %s", (board_id,))
        _exec(connection, "DELETE FROM boards WHERE id = %s", (board_id,))
    attachments.remove(files)


# --- Board sharing ---------------------------------------------------------


def _board_members(connection: Connection, board_id: str) -> list[dict[str, Any]]:
    """Everyone who can open the board: the owner first, then shares by date."""
    rows = _all(
        connection,
        """
        SELECT users.id, COALESCE(users.email, users.username) AS email, users.nickname,
            1 AS is_owner, boards.created_at AS since
        FROM boards JOIN users ON users.id = boards.user_id
        WHERE boards.id = %s
        UNION ALL
        SELECT users.id, COALESCE(users.email, users.username) AS email, users.nickname,
            0 AS is_owner, board_shares.created_at AS since
        FROM board_shares JOIN users ON users.id = board_shares.user_id
        WHERE board_shares.board_id = %s
        ORDER BY is_owner DESC, since
        """,
        (board_id, board_id),
    )
    return [
        {
            "id": row["id"],
            "email": row["email"],
            "nickname": row["nickname"],
            "isOwner": bool(row["is_owner"]),
        }
        for row in rows
    ]


def list_board_members(username: str, board_id: str) -> list[dict[str, Any]]:
    with connect() as connection:
        _assert_board_access(connection, username, board_id)
        return _board_members(connection, board_id)


def share_board(username: str, board_id: str, email: str) -> list[dict[str, Any]]:
    """Share a board with an existing user, by email. Owner only."""
    normalized = email.strip().lower()
    with connect() as connection:
        _assert_board_owner(connection, username, board_id)
        target = _one(connection, "SELECT id FROM users WHERE LOWER(email) = %s", (normalized,))
        if target is None:
            raise ShareError(
                "share_not_a_user",
                "This email hasn't been added as a user yet. Only an admin can add users.",
            )
        owner = _one(connection, "SELECT user_id FROM boards WHERE id = %s", (board_id,))
        if target["id"] == owner["user_id"]:
            raise ShareError("share_own_board", "You already own this board.")
        existing = _one(
            connection,
            "SELECT board_id FROM board_shares WHERE board_id = %s AND user_id = %s",
            (board_id, target["id"]),
        )
        if existing is not None:
            raise ShareError(
                "share_already_shared", "This board is already shared with that email."
            )
        _exec(
            connection,
            "INSERT INTO board_shares(board_id, user_id, created_at) VALUES (%s, %s, %s)",
            (board_id, target["id"], utc_now()),
        )
        return _board_members(connection, board_id)


def unshare_board(username: str, board_id: str, user_id: str) -> list[dict[str, Any]]:
    """Stop sharing a board with a user. Owner only."""
    with connect() as connection:
        _assert_board_owner(connection, username, board_id)
        removed = _exec(
            connection,
            "DELETE FROM board_shares WHERE board_id = %s AND user_id = %s",
            (board_id, user_id),
        )
        if not removed:
            raise ValueError("This board is not shared with that user")
        return _board_members(connection, board_id)


# --- Labels ----------------------------------------------------------------
# Everyone who can open a board manages its labels, owner or not.


def _board_labels(connection: Connection, board_id: str) -> list[dict[str, Any]]:
    """The board's labels in palette order, with how many cards carry each."""
    rows = _all(
        connection,
        """
        SELECT labels.id, labels.name, labels.color, COUNT(card_labels.card_id) AS card_count
        FROM labels
        LEFT JOIN card_labels ON card_labels.label_id = labels.id
        WHERE labels.board_id = %s
        GROUP BY labels.id, labels.name, labels.color
        """,
        (board_id,),
    )
    rows.sort(key=lambda row: LABEL_COLORS.index(row["color"]))
    return [
        {"id": row["id"], "name": row["name"], "color": row["color"], "cardCount": row["card_count"]}
        for row in rows
    ]


def _assert_color_free(
    connection: Connection, board_id: str, color: str, label_id: str | None = None
) -> None:
    """A color belongs to one label per board; the label being edited keeps its own."""
    taken = _one(
        connection,
        "SELECT id FROM labels WHERE board_id = %s AND color = %s",
        (board_id, color),
    )
    if taken is not None and taken["id"] != label_id:
        raise LabelError("label_color_taken", "That color is already used on this board.")


def list_labels(username: str, board_id: str) -> list[dict[str, Any]]:
    with connect() as connection:
        _assert_board_access(connection, username, board_id)
        return _board_labels(connection, board_id)


def create_label(username: str, board_id: str, name: str, color: str) -> list[dict[str, Any]]:
    with connect() as connection:
        _assert_board_access(connection, username, board_id)
        _assert_color_free(connection, board_id, color)
        _exec(
            connection,
            "INSERT INTO labels(id, board_id, name, color, created_at) VALUES (%s, %s, %s, %s, %s)",
            (f"label-{token_urlsafe(12)}", board_id, name, color, utc_now()),
        )
        return _board_labels(connection, board_id)


def update_label(
    username: str, board_id: str, label_id: str, name: str, color: str
) -> list[dict[str, Any]]:
    with connect() as connection:
        _assert_board_access(connection, username, board_id)
        label = _one(
            connection,
            "SELECT id FROM labels WHERE id = %s AND board_id = %s",
            (label_id, board_id),
        )
        if label is None:
            raise ValueError("Label not found")
        _assert_color_free(connection, board_id, color, label_id)
        _exec(
            connection,
            "UPDATE labels SET name = %s, color = %s WHERE id = %s",
            (name, color, label_id),
        )
        return _board_labels(connection, board_id)


def delete_label(username: str, board_id: str, label_id: str) -> list[dict[str, Any]]:
    """Delete a label; the cards that carry it lose it (card_labels cascades)."""
    with connect() as connection:
        _assert_board_access(connection, username, board_id)
        removed = _exec(
            connection,
            "DELETE FROM labels WHERE id = %s AND board_id = %s",
            (label_id, board_id),
        )
        if not removed:
            raise ValueError("Label not found")
        return _board_labels(connection, board_id)


# --- Board read ------------------------------------------------------------


def get_board_for_user(username: str) -> dict[str, Any]:
    with connect() as connection:
        board_id = board_id_for_user(connection, username)
        return _read_board(connection, board_id)


def get_board(username: str, board_id: str) -> dict[str, Any]:
    with connect() as connection:
        _assert_board_access(connection, username, board_id)
        return _read_board(connection, board_id)


def _read_board(connection: Connection, board_id: str) -> dict[str, Any]:
    board = _one(connection, "SELECT id, title FROM boards WHERE id = %s", (board_id,))
    columns = _all(
        connection,
        "SELECT id, title FROM `columns` WHERE board_id = %s ORDER BY position",
        (board_id,),
    )
    cards = _all(
        connection,
        """
        SELECT cards.id, cards.title, cards.details, cards.created_at, cards.target_date,
            COALESCE(creators.email, creators.username) AS created_by,
            creators.nickname AS created_by_nickname
        FROM cards
        LEFT JOIN users AS creators ON creators.id = cards.created_by
        WHERE cards.board_id = %s AND cards.completed_at IS NULL
        """,
        (board_id,),
    )
    completed = _all(
        connection,
        """
        SELECT id, title, completed_at FROM cards
        WHERE board_id = %s AND completed_at IS NOT NULL
        ORDER BY completed_at DESC
        """,
        (board_id,),
    )
    positions = _all(
        connection,
        "SELECT column_id, card_id, position FROM card_positions WHERE board_id = %s ORDER BY position",
        (board_id,),
    )
    card_labels = _all(
        connection,
        """
        SELECT card_labels.card_id, card_labels.label_id FROM card_labels
        JOIN cards ON cards.id = card_labels.card_id
        WHERE cards.board_id = %s AND cards.completed_at IS NULL
        """,
        (board_id,),
    )

    message_counts = _all(
        connection,
        """
        SELECT card_messages.card_id, COUNT(*) AS count FROM card_messages
        JOIN cards ON cards.id = card_messages.card_id
        WHERE cards.board_id = %s AND cards.completed_at IS NULL
        GROUP BY card_messages.card_id
        """,
        (board_id,),
    )
    message_count_by_card = {row["card_id"]: row["count"] for row in message_counts}

    attachment_counts = _all(
        connection,
        """
        SELECT card_attachments.card_id, COUNT(*) AS count FROM card_attachments
        JOIN cards ON cards.id = card_attachments.card_id
        WHERE cards.board_id = %s AND cards.completed_at IS NULL
        GROUP BY card_attachments.card_id
        """,
        (board_id,),
    )
    attachment_count_by_card = {row["card_id"]: row["count"] for row in attachment_counts}

    card_ids_by_column: dict[str, list[str]] = {column["id"]: [] for column in columns}
    for position in positions:
        card_ids_by_column[position["column_id"]].append(position["card_id"])
    label_ids_by_card: dict[str, list[str]] = {card["id"]: [] for card in cards}
    for card_label in card_labels:
        label_ids_by_card[card_label["card_id"]].append(card_label["label_id"])

    return {
        "id": board["id"],
        "title": board["title"],
        "columns": [
            {
                "id": column["id"],
                "title": column_title(column["id"], column["title"]),
                "cardIds": card_ids_by_column[column["id"]],
            }
            for column in columns
        ],
        "cards": {
            card["id"]: {
                "id": card["id"],
                "title": card["title"],
                "details": card["details"] or "",
                # The creator's email; None once that user is deleted.
                "createdBy": card["created_by"],
                "createdByNickname": card["created_by_nickname"],
                "createdAt": iso_utc(card["created_at"]),
                # "YYYY-MM-DD", or None when the card has no target date.
                "targetDate": card["target_date"].isoformat() if card["target_date"] else None,
                "labelIds": label_ids_by_card[card["id"]],
                "messageCount": message_count_by_card.get(card["id"], 0),
                "attachmentCount": attachment_count_by_card.get(card["id"], 0),
            }
            for card in cards
        },
        "labels": _board_labels(connection, board_id),
        "completed": [
            {
                "id": card["id"],
                "title": card["title"],
                "completedAt": iso_utc(card["completed_at"]),
            }
            for card in completed
        ],
    }


# --- Column / card mutations (return the affected board id) ----------------


def _set_card_labels(
    connection: Connection, board_id: str, card_id: str, label_ids: list[str]
) -> None:
    """Replace a card's labels; each one must be a label of the card's board."""
    wanted = set(label_ids)
    if wanted:
        placeholders = ", ".join(["%s"] * len(wanted))
        found = _one(
            connection,
            f"SELECT COUNT(*) AS count FROM labels WHERE board_id = %s AND id IN ({placeholders})",
            (board_id, *wanted),
        )["count"]
        if found != len(wanted):
            raise ValueError("Label not found")
    _exec(connection, "DELETE FROM card_labels WHERE card_id = %s", (card_id,))
    with connection.cursor() as cursor:
        cursor.executemany(
            "INSERT INTO card_labels(card_id, label_id) VALUES (%s, %s)",
            [(card_id, label_id) for label_id in wanted],
        )


class _Keep:
    """The type of KEEP: an update argument that leaves a field as it is."""


# Unlike None, which clears a nullable field, KEEP leaves it untouched.
KEEP = _Keep()


def create_card(
    username: str,
    card_id: str,
    column_id: str,
    title: str,
    details: str,
    label_ids: list[str] | None = None,
    target_date: date | None = None,
) -> str:
    with connect() as connection:
        board_id = _board_id_for_column(connection, username, column_id)
        existing_card = _one(
            connection, "SELECT id FROM cards WHERE id = %s", (card_id,)
        )
        if existing_card is not None:
            raise ValueError("Card ID already exists")
        now = utc_now()
        _exec(
            connection,
            """
            INSERT INTO cards(id, board_id, title, details, target_date, created_by, created_at, updated_at)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
            """,
            (card_id, board_id, title, details, target_date, _user_id(connection, username), now, now),
        )
        next_position = _one(
            connection,
            "SELECT COALESCE(MAX(position) + 1, 0) AS position FROM card_positions WHERE column_id = %s",
            (column_id,),
        )["position"]
        _exec(
            connection,
            "INSERT INTO card_positions(board_id, column_id, card_id, position) VALUES (%s, %s, %s, %s)",
            (board_id, column_id, card_id, next_position),
        )
        if label_ids:
            _set_card_labels(connection, board_id, card_id, label_ids)
        _exec(
            connection,
            "UPDATE boards SET updated_at = %s WHERE id = %s",
            (now, board_id),
        )
    return board_id


def update_card(
    username: str,
    card_id: str,
    title: str,
    details: str | None,
    column_id: str | None = None,
    label_ids: list[str] | None = None,
    target_date: date | None | _Keep = KEEP,
) -> str:
    with connect() as connection:
        board_id = _board_id_for_card(connection, username, card_id)
        _exec(
            connection,
            "UPDATE cards SET title = %s, details = %s, updated_at = %s WHERE id = %s AND board_id = %s",
            (title, details, utc_now(), card_id, board_id),
        )
        # KEEP leaves the target date as it is; None clears it.
        if target_date is not KEEP:
            _exec(
                connection,
                "UPDATE cards SET target_date = %s WHERE id = %s AND board_id = %s",
                (target_date, card_id, board_id),
            )
        # A new status moves the card to the end of that column; its current
        # column keeps the card where it is.
        if column_id is not None:
            current = _one(
                connection, "SELECT column_id FROM card_positions WHERE card_id = %s", (card_id,)
            )
            if current is None or current["column_id"] != column_id:
                _place_card(connection, board_id, card_id, column_id)
        # None keeps the card's labels; a list replaces them.
        if label_ids is not None:
            _set_card_labels(connection, board_id, card_id, label_ids)
        _exec(
            connection,
            "UPDATE boards SET updated_at = %s WHERE id = %s",
            (utc_now(), board_id),
        )
    return board_id


def delete_card(username: str, card_id: str) -> str:
    with connect() as connection:
        board_id = _board_id_for_card(connection, username, card_id)
        files = _attachment_ids(connection, "cards.id = %s", (card_id,))
        _exec(
            connection,
            "DELETE FROM cards WHERE id = %s AND board_id = %s",
            (card_id, board_id),
        )
        _exec(
            connection,
            "UPDATE boards SET updated_at = %s WHERE id = %s",
            (utc_now(), board_id),
        )
        normalize_positions(connection, board_id)
    attachments.remove(files)
    return board_id


def complete_card(username: str, card_id: str) -> str:
    """Archive a card off the board: stamp completed_at and drop its position so
    it leaves every column. One-way; the card survives only in dashboard stats."""
    with connect() as connection:
        board_id = _board_id_for_card(connection, username, card_id)
        now = utc_now()
        _exec(
            connection,
            """
            UPDATE cards SET completed_at = %s, updated_at = %s
            WHERE id = %s AND board_id = %s AND completed_at IS NULL
            """,
            (now, now, card_id, board_id),
        )
        _exec(
            connection,
            "DELETE FROM card_positions WHERE card_id = %s AND board_id = %s",
            (card_id, board_id),
        )
        normalize_positions(connection, board_id)
        _exec(
            connection,
            "UPDATE boards SET updated_at = %s WHERE id = %s",
            (now, board_id),
        )
    return board_id


# --- Card messages ---------------------------------------------------------
# Everyone who can open a board posts on its cards; only a message's author may
# edit or delete it. Each change returns the card's refreshed thread.


def _card_messages(connection: Connection, card_id: str, user_id: str) -> list[dict[str, Any]]:
    """A card's messages, oldest first. `mine` marks the ones `user_id` wrote."""
    rows = _all(
        connection,
        """
        SELECT card_messages.id, card_messages.user_id, card_messages.body,
            card_messages.created_at, card_messages.edited_at,
            COALESCE(authors.email, authors.username) AS author,
            authors.nickname AS author_nickname
        FROM card_messages
        LEFT JOIN users AS authors ON authors.id = card_messages.user_id
        WHERE card_messages.card_id = %s
        ORDER BY card_messages.created_at, card_messages.id
        """,
        (card_id,),
    )
    return [
        {
            "id": row["id"],
            # The author's email; None once that user is deleted.
            "author": row["author"],
            "authorNickname": row["author_nickname"],
            "mine": row["user_id"] == user_id,
            "body": row["body"],
            "createdAt": iso_utc(row["created_at"]),
            "editedAt": iso_utc(row["edited_at"]),
        }
        for row in rows
    ]


def _assert_message_author(
    connection: Connection, card_id: str, message_id: str, user_id: str
) -> None:
    message = _one(
        connection,
        "SELECT user_id FROM card_messages WHERE id = %s AND card_id = %s",
        (message_id, card_id),
    )
    if message is None:
        raise ValueError("Message not found")
    if message["user_id"] != user_id:
        raise NotAuthorError("Only its author can change this message")


def list_card_messages(username: str, card_id: str) -> list[dict[str, Any]]:
    with connect() as connection:
        _board_id_for_card(connection, username, card_id)
        return _card_messages(connection, card_id, _user_id(connection, username))


def add_card_message(username: str, card_id: str, body: str) -> list[dict[str, Any]]:
    with connect() as connection:
        _board_id_for_card(connection, username, card_id)
        user_id = _user_id(connection, username)
        _exec(
            connection,
            "INSERT INTO card_messages(id, card_id, user_id, body, created_at) VALUES (%s, %s, %s, %s, %s)",
            (f"msg-{token_urlsafe(12)}", card_id, user_id, body, utc_now()),
        )
        return _card_messages(connection, card_id, user_id)


def edit_card_message(
    username: str, card_id: str, message_id: str, body: str
) -> list[dict[str, Any]]:
    with connect() as connection:
        _board_id_for_card(connection, username, card_id)
        user_id = _user_id(connection, username)
        _assert_message_author(connection, card_id, message_id, user_id)
        _exec(
            connection,
            "UPDATE card_messages SET body = %s, edited_at = %s WHERE id = %s",
            (body, utc_now(), message_id),
        )
        return _card_messages(connection, card_id, user_id)


def delete_card_message(username: str, card_id: str, message_id: str) -> list[dict[str, Any]]:
    with connect() as connection:
        _board_id_for_card(connection, username, card_id)
        user_id = _user_id(connection, username)
        _assert_message_author(connection, card_id, message_id, user_id)
        _exec(connection, "DELETE FROM card_messages WHERE id = %s", (message_id,))
        return _card_messages(connection, card_id, user_id)


# --- Card attachments ------------------------------------------------------
# Everyone who can open a board attaches files to its cards; a file's uploader
# or the board's owner may delete it. Each change returns the card's refreshed
# file list. The bytes live on disk (attachments.py), named by the row's id.


def _attachment_ids(connection: Connection, where: str, params: tuple) -> list[str]:
    """The ids of the files on the cards matching `where` (over `cards`), read
    before those cards are deleted so their files can be removed afterwards."""
    rows = _all(
        connection,
        f"""
        SELECT card_attachments.id FROM card_attachments
        JOIN cards ON cards.id = card_attachments.card_id
        WHERE {where}
        """,
        params,
    )
    return [row["id"] for row in rows]


def _card_attachments(
    connection: Connection, username: str, card_id: str, board_id: str
) -> list[dict[str, Any]]:
    """A card's files, oldest first. `mine` marks the ones the user uploaded;
    `canDelete` the ones they may delete (theirs, or any on a board they own)."""
    user_id = _user_id(connection, username)
    is_owner = _is_board_owner(connection, username, board_id)
    rows = _all(
        connection,
        """
        SELECT card_attachments.id, card_attachments.user_id, card_attachments.filename,
            card_attachments.content_type, card_attachments.size, card_attachments.created_at,
            COALESCE(uploaders.email, uploaders.username) AS uploader,
            uploaders.nickname AS uploader_nickname
        FROM card_attachments
        LEFT JOIN users AS uploaders ON uploaders.id = card_attachments.user_id
        WHERE card_attachments.card_id = %s
        ORDER BY card_attachments.created_at, card_attachments.id
        """,
        (card_id,),
    )
    return [
        {
            "id": row["id"],
            "filename": row["filename"],
            "contentType": row["content_type"],
            "size": row["size"],
            # The uploader's email; None once that user is deleted.
            "uploader": row["uploader"],
            "uploaderNickname": row["uploader_nickname"],
            "mine": row["user_id"] == user_id,
            "canDelete": is_owner or row["user_id"] == user_id,
            "createdAt": iso_utc(row["created_at"]),
        }
        for row in rows
    ]


def list_card_attachments(username: str, card_id: str) -> list[dict[str, Any]]:
    with connect() as connection:
        board_id = _board_id_for_card(connection, username, card_id)
        return _card_attachments(connection, username, card_id, board_id)


def get_card_attachment(username: str, card_id: str, attachment_id: str) -> dict[str, Any]:
    """A file's stored name and type, for serving it to someone who can open its board."""
    with connect() as connection:
        _board_id_for_card(connection, username, card_id)
        row = _one(
            connection,
            "SELECT filename, content_type FROM card_attachments WHERE id = %s AND card_id = %s",
            (attachment_id, card_id),
        )
    if row is None:
        raise ValueError("File not found")
    return row


def add_card_attachment(
    username: str, card_id: str, filename: str, content_type: str, data: bytes
) -> list[dict[str, Any]]:
    attachment_id = f"att-{token_urlsafe(16)}"
    try:
        with connect() as connection:
            board_id = _board_id_for_card(connection, username, card_id)
            # Lock the card so two uploads cannot both take its last free slot.
            _one(connection, "SELECT id FROM cards WHERE id = %s FOR UPDATE", (card_id,))
            count = _one(
                connection,
                "SELECT COUNT(*) AS count FROM card_attachments WHERE card_id = %s",
                (card_id,),
            )["count"]
            if count >= attachments.ATTACHMENTS_PER_CARD:
                raise AttachmentLimitError(
                    f"A card can have at most {attachments.ATTACHMENTS_PER_CARD} files"
                )
            _exec(
                connection,
                """
                INSERT INTO card_attachments(id, card_id, user_id, filename, content_type, size, created_at)
                VALUES (%s, %s, %s, %s, %s, %s, %s)
                """,
                (
                    attachment_id,
                    card_id,
                    _user_id(connection, username),
                    filename,
                    content_type,
                    len(data),
                    utc_now(),
                ),
            )
            # Written before the commit: a failed write rolls the row back, and a
            # failed commit removes the file below.
            attachments.write(attachment_id, data)
            return _card_attachments(connection, username, card_id, board_id)
    except Exception:
        attachments.remove([attachment_id])
        raise


def delete_card_attachment(
    username: str, card_id: str, attachment_id: str
) -> list[dict[str, Any]]:
    with connect() as connection:
        board_id = _board_id_for_card(connection, username, card_id)
        row = _one(
            connection,
            "SELECT user_id FROM card_attachments WHERE id = %s AND card_id = %s",
            (attachment_id, card_id),
        )
        if row is None:
            raise ValueError("File not found")
        if row["user_id"] != _user_id(connection, username) and not _is_board_owner(
            connection, username, board_id
        ):
            raise NotAuthorError("Only its uploader or the board's owner can delete this file")
        _exec(connection, "DELETE FROM card_attachments WHERE id = %s", (attachment_id,))
        result = _card_attachments(connection, username, card_id, board_id)
    attachments.remove([attachment_id])
    return result


def move_card(username: str, card_id: str, column_id: str, position: int) -> str:
    with connect() as connection:
        board_id = _board_id_for_card(connection, username, card_id)
        _place_card(connection, board_id, card_id, column_id, position)
        _exec(
            connection,
            "UPDATE boards SET updated_at = %s WHERE id = %s",
            (utc_now(), board_id),
        )
    return board_id


def _place_card(
    connection: Connection, board_id: str, card_id: str, column_id: str, position: int | None = None
) -> None:
    """Put a card at `position` in a column of its board; None means at the end."""
    column = _one(
        connection,
        "SELECT id FROM `columns` WHERE id = %s AND board_id = %s",
        (column_id, board_id),
    )
    if column is None or (position is not None and position < 0):
        raise ValueError("Invalid card move")
    _exec(
        connection,
        "DELETE FROM card_positions WHERE card_id = %s AND board_id = %s",
        (card_id, board_id),
    )
    normalize_positions(connection, board_id)
    count = _one(
        connection,
        "SELECT COUNT(*) AS count FROM card_positions WHERE column_id = %s",
        (column_id,),
    )["count"]
    insert_position = count if position is None else min(position, count)
    # Large-offset shuffle to sidestep the UNIQUE(column_id, position)
    # constraint mid-update, then normalize back to contiguous positions.
    _exec(
        connection,
        "UPDATE card_positions SET position = position + 1000000 WHERE column_id = %s AND position >= %s",
        (column_id, insert_position),
    )
    _exec(
        connection,
        "UPDATE card_positions SET position = position - 999999 WHERE column_id = %s AND position >= %s",
        (column_id, insert_position + 1000000),
    )
    _exec(
        connection,
        "INSERT INTO card_positions(board_id, column_id, card_id, position) VALUES (%s, %s, %s, %s)",
        (board_id, column_id, card_id, insert_position),
    )
    normalize_positions(connection, board_id)


def normalize_positions(connection: Connection, board_id: str) -> None:
    columns = _all(
        connection, "SELECT id FROM `columns` WHERE board_id = %s", (board_id,)
    )
    for column in columns:
        ordered = _all(
            connection,
            "SELECT card_id FROM card_positions WHERE column_id = %s ORDER BY position",
            (column["id"],),
        )
        for position, card in enumerate(ordered):
            _exec(
                connection,
                "UPDATE card_positions SET position = %s WHERE board_id = %s AND card_id = %s",
                (position, board_id, card["card_id"]),
            )
