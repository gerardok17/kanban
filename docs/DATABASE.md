# Database proposal

## Storage

Use MariaDB as the runtime database — the `kanbanpmdb` database inside the shared
`homelab-db` container. The backend connects with PyMySQL using the `MYSQL_*`
environment variables (see `.env.example`) and creates the tables on startup if
they do not exist. Data persists in the `homelab-db` volume, so replacing the app
container never removes user data.

The JSON contract is in [database-schema.json](database-schema.json). It is a
normalized export shape: users, boards, columns, and cards are separate
collections, with `column.cardIds` preserving card order.

## Relational model

- `users`: `id` primary key, unique `username` (mirrors the email), unique `email`
  (the Google sign-in allowlist key), nullable `password_hash` (unused since sign-in
  became Google-only), `role` (`admin` or `user`, default `user`), `created_at`,
  nullable `nickname` (at most 32 characters; shown instead of the email once set),
  nullable `picture_url` (the Google profile photo, refreshed on every sign-in),
  and `language` (`en` or `es`, default `en`; the language the app shows the user).
- `boards`: `id` primary key, `user_id` foreign key to `users`, `title`,
  `position`, `created_at`, and `updated_at`. There is no unique constraint on
  `user_id` — a user can own multiple boards.
- `columns`: `id` primary key, `board_id` foreign key to `boards`, `title`, and
  `position`. A unique `(board_id, position)` constraint preserves column order.
- `cards`: `id` primary key, `board_id` foreign key to `boards`, `title`,
  nullable `details`, nullable `created_by` (foreign key to `users`: who created
  the card, set to `NULL` when that user is deleted so the card stays on its
  board), `created_at`, `updated_at`, nullable `completed_at`, and nullable
  `target_date` (a `DATE`: the day the card should be done by, with no time or
  time zone; the browser compares it with the viewer's local today).
- `board_shares`: `board_id` and `user_id` (composite primary key, both foreign
  keys, cascading), and `created_at`. The users a board is shared with;
  `boards.user_id` remains its one owner.
- `labels`: `id` primary key, `board_id` foreign key to `boards` (cascading),
  `name`, `color` (a palette key such as `blue`; the UI owns the hex), and
  `created_at`. A unique `(board_id, color)` constraint gives each color to one
  label per board, so a board has at most eight labels.
- `card_labels`: `card_id` and `label_id` (composite primary key, both foreign
  keys, cascading). Which labels each card carries.
- `card_messages`: `id` primary key, `card_id` foreign key to `cards`
  (cascading), nullable `user_id` (foreign key to `users`: the author, set to
  `NULL` when that user is deleted so the message stays), `body` (Markdown),
  `created_at`, and nullable `edited_at`. Both timestamps are `DATETIME(6)`, so a
  thread keeps its order when two messages land in the same second.
- `card_attachments`: `id` primary key, `card_id` foreign key to `cards`
  (cascading), nullable `user_id` (foreign key to `users`: the uploader, set to
  `NULL` when that user is deleted so the file stays), `filename` (as uploaded,
  without folders), `content_type`, `size` (bytes), and `created_at`
  (`DATETIME(6)`). The bytes are not in the database: each file is stored on disk
  as `UPLOADS_DIR/<id>` (`/app/data/uploads` in the container, a bind-mounted
  host folder in production). Deleting a card, a board, or a user removes the
  files of the cards that go with it.
- `card_positions`: `board_id`, `column_id`, `card_id`, and `position`, with
  foreign keys and unique `(column_id, position)` and `(column_id, card_id)`
  constraints. This is the relational equivalent of `column.cardIds` and makes
  moving a card an explicit ordered update.

The seed user comes from `SEED_EMAIL`: a Google-only user (no password) with one
empty starter board. The first user (oldest `created_at`) is the owner: always an
`admin` (restored on every startup) and never deletable. Admins manage the other
users; `role` is an app-level role, separate from any per-board permission.

## Initialization and versioning

On application startup (from the FastAPI lifespan), connect to MariaDB, create the
tables if absent (InnoDB, `utf8mb4`, `DATETIME` timestamps), and record the schema
version. Seed the user and one empty starter board only when those records do not
exist. Do not reseed or overwrite user changes on later startups.

Timestamps are stored in UTC and returned as ISO 8601 strings with an explicit
`+00:00` offset, so browsers show them in the viewer's local time.

Migrations are additive, recorded in `schema_migrations`, and applied in order
before serving requests: `1` the base schema, `2` `cards.completed_at`, `3`
`users.email` with a nullable `password_hash` (Google sign-in), `4` `users.role`,
`5` `board_shares`, `6` `cards.created_by`, `7` `labels` with `card_labels`, and
`8` `card_messages`, `9` `card_attachments`, `10` `users.nickname` with
`users.picture_url`, `11` `cards.target_date`, and `12` `users.language`.
Migration 6 credits existing cards to their board's owner, once; afterwards a `NULL`
creator means a deleted user.

## Mutation rules

- Every board read or write resolves the board through the authenticated user;
  client-supplied ownership IDs are never trusted. A user can open a board they own
  or one shared with them; members work with its cards and columns, while sharing,
  unsharing, renaming, and deleting the board are owner-only.
- A board can be deleted only when it has no active cards; its completed cards are
  deleted with it. Sharing is by the email of an existing user.
- Everyone who can open a board manages its labels. Names are trimmed, required,
  and at most 16 characters, and may repeat; a color already used on the board is
  rejected. Deleting a label takes it off every card that carries it.
- Everyone who can open a board posts messages on its cards; only a message's
  author may edit or delete it (not even the board's owner). Bodies are trimmed,
  required, and at most 2000 characters. An edit stamps `edited_at`.
- Everyone who can open a board attaches files to its cards; a file's uploader or
  the board's owner may delete it. Files are PDF, PNG, JPG, GIF, or WEBP (the type
  is read from the file's first bytes, never its name), at most 10 MB each, and at
  most 20 per card.
- User administration (list, add, change role, delete) is admin-only; the role is
  read from the database on every request. Deleting a user also ends their sessions.
- IDs must be non-empty and unique within their entity type.
- Column positions and card positions are zero-based, contiguous integers when
  a board is returned.
- Every card belongs to exactly one column in its board.
- A card move and its position updates occur in one transaction.
- Column names are fixed: Idea, To Do, In Progress, Review (hidden in the UI), and
  Done. The API derives them from the column ID; the stored `columns.title` may hold
  an older custom name and is not shown.
- Board titles are required and trimmed, at most 24 characters on create and rename;
  older, longer ones keep working.
- Card titles are required and trimmed; details may be empty or null.
- Unknown IDs, duplicate IDs, cross-board references, malformed ordering, and
  attempts to mutate another user's board are rejected without partial writes.

## Validation examples

A fresh database seeds one user and one empty board with five columns and no
cards. The second column is displayed as `To Do` and keeps the stable ID
`col-discovery`. Empty columns are valid and are represented with an empty
`cardIds` array. Moving a card changes only its position membership and
ordering. Unknown or duplicate card references are invalid.

## Part 6 API contract

All board routes require the `session` cookie created by `POST /api/auth/login`.
Successful mutation routes return the complete current board using the same
shape as `GET /api/board`.

- `GET /api/board` reads the signed-in user's board.
- `POST /api/board/cards` accepts `{ "columnId": "...", "title": "...", "details": "...", "labelIds": [], "targetDate": "YYYY-MM-DD" }`;
  `targetDate` is optional (null or left out for none) and must be exactly `YYYY-MM-DD`, a real day,
  year 1000 or later. Board cards carry `targetDate` (`"YYYY-MM-DD"` or null).
- `PATCH /api/board/cards/{card_id}` accepts `{ "title": "...", "details": "...", "columnId": "...", "labelIds": [] }`;
  the optional `columnId` is the card's status, and a different column moves the card to its end
  in the same transaction. The optional `labelIds` replaces the card's labels; every id must be a
  label of the card's board (otherwise `404`, and nothing is saved). `targetDate` left out keeps the
  card's target date, a day replaces it, and `null` clears it (same format rules as on create).
- `DELETE /api/board/cards/{card_id}` removes a card and normalizes positions.
- `POST /api/board/cards/{card_id}/move` accepts `{ "columnId": "...", "position": 0 }`.
- Every card in the board carries `messageCount`. The thread itself is read and
  changed through `/api/board/cards/{card_id}/messages`: `GET` lists it oldest first,
  `POST` accepts `{ "body": "..." }`, and `PATCH` / `DELETE` on `.../messages/{message_id}`
  edit or delete one (`403` for someone else's message). Each returns the refreshed
  thread: `[{ "id", "author", "mine", "body", "createdAt", "editedAt" }]`, where
  `author` is the email (`null` once deleted) and `mine` marks the caller's own.
- `GET /api/profile` returns the caller's `email`, `nickname`, `pictureUrl`, `role`,
  `language`, and `boards` (as in `GET /api/boards`). `PATCH /api/profile` accepts
  `nickname` (trimmed, at most 32 characters, printable; empty clears it), `language`
  (`en` or `es`), or both; an omitted field keeps its value. `GET /api/auth/session` carries `nickname`, `pictureUrl`, and `language` too.
- `/api/users` is admin-only, and every change returns the refreshed list, where each
  user has a `language`. `POST` accepts
  `{ "email": "...", "role": "user", "nickname": "", "language": "en" }` (all but the
  email optional). `PATCH /api/users/{user_id}` accepts any of `role`, `nickname`, and
  `language` (`en` or `es`): an omitted field keeps its value, and nicknames follow the
  profile rules. The first user always stays an admin, and admins cannot remove their own
  admin role (`400`, and nothing is saved).
- `GET /api/sam/avatar/{mood}` (signed in) returns SAM's avatar for a known mood (`happy`)
  as `image/webp` with `Cache-Control: private`, from the read-only `SAM_AVATAR_DIR`
  (`/app/data/sam-avatar`): `sam-<mood>-256.webp`, else `sam-<mood>-1024.webp`. An unknown
  mood or a missing file is a `404`.
- Wherever a person's email is returned, their nickname comes with it:
  `createdByNickname` on cards, `authorNickname` on messages, `uploaderNickname`
  on files, `nickname` on board members and users, and `ownerNickname` on boards.
- Every card in the board carries `attachmentCount`. Its files are read and changed
  through `/api/board/cards/{card_id}/attachments`: `GET` lists them oldest first,
  `POST` uploads one as multipart field `file` (`413` over 10 MB, `415` for another
  type, `409` once the card has 20), and `DELETE` on `.../attachments/{attachment_id}`
  deletes one (`403` unless you uploaded it or own the board). Each returns the
  refreshed list: `[{ "id", "filename", "contentType", "size", "uploader", "mine",
  "canDelete", "createdAt" }]`. `GET .../attachments/{attachment_id}` serves the
  file inline, or as a download with `?download=true`.

Unauthenticated requests return `401`. Unknown board-owned IDs return `404`;
empty titles and other invalid payloads return `422`. Refusals the app explains
to the user (sharing, label colors, and file limits) also carry a stable `code` next to
the English `detail`, which the app translates. Failed mutations do not
partially update the database.

## Approval

The user approved this schema and storage approach before Part 6
implementation began.
