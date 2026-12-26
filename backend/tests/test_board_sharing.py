import os
from datetime import datetime, timedelta, timezone
from secrets import token_hex

import pymysql
import pytest
from fastapi.testclient import TestClient

from app import attachments, database
from app.main import app, sessions

# Board access is enforced in SQL, so these tests run against a real MariaDB: a
# disposable database created here and dropped at the end. Inside the dev stack:
#   docker exec kanban-backend-1 sh -c "cd /app/backend && \
#     KANBAN_TEST_DATABASE=kanbanpmdb_test python -m pytest -q tests/test_board_sharing.py"
TEST_DATABASE = os.getenv("KANBAN_TEST_DATABASE", "")
if not TEST_DATABASE:
    pytest.skip("Set KANBAN_TEST_DATABASE to run the MariaDB tests.", allow_module_level=True)
# The database is dropped afterwards, so refuse anything that is not clearly a
# throwaway test database.
if not TEST_DATABASE.endswith("_test") or TEST_DATABASE == database.DB_CONFIG["database"]:
    pytest.exit(f"Refusing to use {TEST_DATABASE!r}: the name must end in _test.", returncode=2)

client = TestClient(app)  # no lifespan: the fixture below initialises the database


@pytest.fixture(scope="module", autouse=True)
def test_database():
    server = {key: value for key, value in database.DB_CONFIG.items() if key != "database"}
    connection = pymysql.connect(**server)
    with connection.cursor() as cursor:
        cursor.execute(f"DROP DATABASE IF EXISTS `{TEST_DATABASE}`")
        cursor.execute(f"CREATE DATABASE `{TEST_DATABASE}` CHARACTER SET utf8mb4")
    original = database.DB_CONFIG["database"]
    database.DB_CONFIG["database"] = TEST_DATABASE
    database.initialize_database()
    yield
    database.DB_CONFIG["database"] = original
    with connection.cursor() as cursor:
        cursor.execute(f"DROP DATABASE IF EXISTS `{TEST_DATABASE}`")
    connection.close()
    sessions.clear()


def make_user(name: str) -> str:
    """An allowlisted user with a starter board, signed in; returns their username."""
    email = f"{name}-{token_hex(4)}@example.com"
    database.create_allowlisted_user(f"user-{token_hex(8)}", email)
    sessions[email] = email  # the session token is the username, for readability
    return email


def as_user(username: str) -> None:
    client.cookies.set("session", username)


def own_board(username: str) -> str:
    as_user(username)
    return next(board["id"] for board in client.get("/api/boards").json() if board["isOwner"])


def member_id(board_id: str, email: str) -> str:
    return next(m["id"] for m in client.get(f"/api/boards/{board_id}/members").json() if m["email"] == email)


def add_card(board_id: str, title: str) -> str:
    board = client.post(
        "/api/board/cards", json={"columnId": f"{board_id}-col-backlog", "title": title}
    ).json()
    return next(card_id for card_id, card in board["cards"].items() if card["title"] == title)


def card_creators(board_id: str) -> dict[str, str | None]:
    cards = client.get(f"/api/boards/{board_id}").json()["cards"].values()
    return {card["title"]: card["createdBy"] for card in cards}


def column_titles(board: dict, column_id: str) -> list[str]:
    column = next(column for column in board["columns"] if column["id"] == column_id)
    return [board["cards"][card_id]["title"] for card_id in column["cardIds"]]


def run_sql(sql: str, params: tuple = ()) -> None:
    with database.connect() as connection, connection.cursor() as cursor:
        cursor.execute(sql, params)


def test_a_board_is_private_until_shared() -> None:
    owner, stranger = make_user("owner"), make_user("stranger")
    board_id = own_board(owner)

    as_user(stranger)
    assert board_id not in [board["id"] for board in client.get("/api/boards").json()]
    assert client.get(f"/api/boards/{board_id}").status_code == 404
    assert client.get(f"/api/boards/{board_id}/members").status_code == 404
    response = client.post(
        "/api/board/cards", json={"columnId": f"{board_id}-col-backlog", "title": "Sneaky"}
    )
    assert response.status_code == 404


def test_the_owner_shares_by_email_and_the_member_works_on_the_board() -> None:
    owner, member = make_user("owner"), make_user("member")
    board_id = own_board(owner)

    response = client.post(f"/api/boards/{board_id}/members", json={"email": member.upper()})
    assert response.status_code == 201
    assert [(m["email"], m["isOwner"]) for m in response.json()] == [(owner, True), (member, False)]

    as_user(member)
    shared = next(board for board in client.get("/api/boards").json() if board["id"] == board_id)
    assert shared["isOwner"] is False
    assert shared["ownerEmail"] == owner
    assert client.get(f"/api/boards/{board_id}").status_code == 200

    card_id = add_card(board_id, "Member card")
    assert client.patch(f"/api/board/cards/{card_id}", json={"title": "Edited"}).status_code == 200
    move = {"columnId": f"{board_id}-col-progress", "position": 0}
    assert client.post(f"/api/board/cards/{card_id}/move", json=move).status_code == 200
    assert client.post(f"/api/board/cards/{card_id}/complete").status_code == 200
    other_id = add_card(board_id, "Another")
    assert client.delete(f"/api/board/cards/{other_id}").status_code == 200


def test_only_the_owner_manages_the_board() -> None:
    owner, member, third = make_user("owner"), make_user("member"), make_user("third")
    board_id = own_board(owner)
    client.post(f"/api/boards/{board_id}/members", json={"email": member})
    member_user_id = member_id(board_id, member)

    as_user(member)
    assert client.post(f"/api/boards/{board_id}/members", json={"email": third}).status_code == 403
    assert client.delete(f"/api/boards/{board_id}/members/{member_user_id}").status_code == 403
    assert client.patch(f"/api/boards/{board_id}", json={"title": "Mine now"}).status_code == 403
    assert client.delete(f"/api/boards/{board_id}").status_code == 403
    assert client.get(f"/api/boards/{board_id}").status_code == 200


def test_share_requests_are_validated() -> None:
    owner, member, stranger = make_user("owner"), make_user("member"), make_user("stranger")
    board_id = own_board(owner)
    members_url = f"/api/boards/{board_id}/members"

    unknown = client.post(members_url, json={"email": "nobody@example.com"})
    assert unknown.status_code == 422
    # The code is what the app translates; the English detail is for other clients.
    assert unknown.json() == {
        "detail": "This email hasn't been added as a user yet. Only an admin can add users.",
        "code": "share_not_a_user",
    }
    assert client.post(members_url, json={"email": owner}).json()["code"] == "share_own_board"
    assert client.post(members_url, json={"email": member}).status_code == 201
    duplicate = client.post(members_url, json={"email": member})
    assert duplicate.status_code == 422
    assert duplicate.json()["code"] == "share_already_shared"

    # Someone who cannot open the board learns nothing about it.
    as_user(stranger)
    assert client.post(members_url, json={"email": stranger}).status_code == 404


def test_unsharing_removes_access() -> None:
    owner, member = make_user("owner"), make_user("member")
    board_id = own_board(owner)
    client.post(f"/api/boards/{board_id}/members", json={"email": member})
    member_user_id = member_id(board_id, member)

    response = client.delete(f"/api/boards/{board_id}/members/{member_user_id}")
    assert response.status_code == 200
    assert [m["email"] for m in response.json()] == [owner]
    assert client.delete(f"/api/boards/{board_id}/members/{member_user_id}").status_code == 404

    as_user(member)
    assert board_id not in [board["id"] for board in client.get("/api/boards").json()]
    assert client.get(f"/api/boards/{board_id}").status_code == 404


def test_only_a_board_without_active_cards_can_be_deleted() -> None:
    owner = make_user("owner")
    as_user(owner)
    board_id = client.post("/api/boards", json={"title": "Temporary"}).json()["id"]
    card_id = add_card(board_id, "Still active")

    blocked = client.delete(f"/api/boards/{board_id}")
    assert blocked.status_code == 400
    assert blocked.json()["detail"] == "Only a board without cards can be deleted"

    # Completed (archived) cards do not block deletion; they go with the board.
    client.post(f"/api/board/cards/{card_id}/complete")
    assert client.delete(f"/api/boards/{board_id}").status_code == 200
    assert board_id not in [board["id"] for board in client.get("/api/boards").json()]


def test_deleting_users_cleans_up_shares_and_owned_boards() -> None:
    owner, member = make_user("owner"), make_user("member")
    board_id = own_board(owner)
    client.post(f"/api/boards/{board_id}/members", json={"email": member})

    database.delete_user(member_id(board_id, member))
    assert [m["email"] for m in client.get(f"/api/boards/{board_id}/members").json()] == [owner]

    second = make_user("second")
    as_user(owner)
    client.post(f"/api/boards/{board_id}/members", json={"email": second})
    database.delete_user(member_id(board_id, owner))
    as_user(second)
    assert board_id not in [board["id"] for board in client.get("/api/boards").json()]


def test_cards_record_who_created_them_and_when() -> None:
    owner, member = make_user("owner"), make_user("member")
    board_id = own_board(owner)
    client.post(f"/api/boards/{board_id}/members", json={"email": member})
    add_card(board_id, "Owner card")
    as_user(member)
    card_id = add_card(board_id, "Member card")
    assert card_creators(board_id) == {"Owner card": owner, "Member card": member}

    # An explicit UTC offset, so browsers convert it to local time.
    created_at = datetime.fromisoformat(
        client.get(f"/api/boards/{board_id}").json()["cards"][card_id]["createdAt"]
    )
    assert created_at.utcoffset() == timedelta(0)
    assert abs(datetime.now(timezone.utc) - created_at) < timedelta(minutes=1)


def test_the_v6_backfill_runs_only_once() -> None:
    owner, member = make_user("owner"), make_user("member")
    board_id = own_board(owner)
    client.post(f"/api/boards/{board_id}/members", json={"email": member})
    as_user(member)
    add_card(board_id, "By a deleted user")
    database.delete_user(member_id(board_id, member))

    # The card stays on the board, and later startups never credit it to anyone.
    database.initialize_database()
    as_user(owner)
    assert card_creators(board_id) == {"By a deleted user": None}

    # On a database from before v6, existing cards go to the board's owner.
    legacy_id = add_card(board_id, "From before v6")
    run_sql("UPDATE cards SET created_by = NULL WHERE id = %s", (legacy_id,))
    run_sql("DELETE FROM schema_migrations WHERE version = 6")
    database.initialize_database()
    assert card_creators(board_id)["From before v6"] == owner


def test_editing_a_card_can_change_its_status() -> None:
    owner = make_user("owner")
    board_id = own_board(owner)
    progress = f"{board_id}-col-progress"
    first, second = add_card(board_id, "First"), add_card(board_id, "Second")
    client.post(f"/api/board/cards/{second}/move", json={"columnId": progress, "position": 0})

    # A new status moves the card to the end of that column, along with the edit.
    edit = {"title": "First, moved", "columnId": progress}
    board = client.patch(f"/api/board/cards/{first}", json=edit).json()
    assert column_titles(board, progress) == ["Second", "First, moved"]

    # Its current status keeps the card where it is.
    board = client.patch(f"/api/board/cards/{second}", json={"title": "Second", "columnId": progress}).json()
    assert column_titles(board, progress) == ["Second", "First, moved"]

    # A column of another board is rejected, and nothing is saved, not even the title.
    other_column = f"{own_board(make_user('other'))}-col-progress"
    as_user(owner)
    sneaky = {"title": "Sneaky", "columnId": other_column}
    assert client.patch(f"/api/board/cards/{first}", json=sneaky).status_code == 404
    board = client.get(f"/api/boards/{board_id}").json()
    assert column_titles(board, progress) == ["Second", "First, moved"]


def target_dates(board: dict) -> dict[str, str | None]:
    return {card["title"]: card["targetDate"] for card in board["cards"].values()}


def test_a_card_has_an_optional_target_date() -> None:
    owner = make_user("owner")
    board_id = own_board(owner)
    backlog = f"{board_id}-col-backlog"
    client.post("/api/board/cards", json={"columnId": backlog, "title": "Undated"})
    dated = {"columnId": backlog, "title": "Dated", "targetDate": "2027-01-29"}
    board = client.post("/api/board/cards", json=dated).json()
    assert target_dates(board) == {"Undated": None, "Dated": "2027-01-29"}
    card_id = next(card["id"] for card in board["cards"].values() if card["title"] == "Dated")
    url = f"/api/board/cards/{card_id}"

    # An edit without targetDate keeps it; a new one replaces it; null clears it.
    board = client.patch(url, json={"title": "Dated v2"}).json()
    assert target_dates(board)["Dated v2"] == "2027-01-29"
    board = client.patch(url, json={"title": "Dated v2", "targetDate": "2027-02-14"}).json()
    assert target_dates(board)["Dated v2"] == "2027-02-14"
    board = client.patch(url, json={"title": "Dated v2", "targetDate": None}).json()
    assert target_dates(board)["Dated v2"] is None

    # Moving the card to Done or completing it keeps the date stored (the UI
    # only hides it there).
    client.patch(url, json={"title": "Dated v2", "targetDate": "2027-02-14"})
    done = f"{board_id}-col-done"
    board = client.post(f"{url}/move", json={"columnId": done, "position": 0}).json()
    assert target_dates(board)["Dated v2"] == "2027-02-14"
    client.post(f"{url}/complete")
    with database.connect() as connection:
        row = database._one(connection, "SELECT target_date FROM cards WHERE id = %s", (card_id,))
    assert row["target_date"].isoformat() == "2027-02-14"


def labels_url(board_id: str) -> str:
    return f"/api/boards/{board_id}/labels"


def test_every_member_manages_the_board_labels() -> None:
    owner, member, stranger = make_user("owner"), make_user("member"), make_user("stranger")
    board_id = own_board(owner)
    client.post(f"/api/boards/{board_id}/members", json={"email": member})

    created = client.post(labels_url(board_id), json={"name": " Bug ", "color": "red"})
    assert created.status_code == 201
    [bug] = created.json()
    assert (bug["name"], bug["color"], bug["cardCount"]) == ("Bug", "red", 0)

    # A member who is not the owner adds, edits, and deletes labels too.
    as_user(member)
    client.post(labels_url(board_id), json={"name": "Feature", "color": "blue"})
    recolor = {"name": "Bugfix", "color": "orange"}
    labels = client.patch(f"{labels_url(board_id)}/{bug['id']}", json=recolor).json()
    # Listed in palette order: blue before orange.
    assert [(label["name"], label["color"]) for label in labels] == [
        ("Feature", "blue"),
        ("Bugfix", "orange"),
    ]
    remaining = client.delete(f"{labels_url(board_id)}/{bug['id']}").json()
    assert [label["name"] for label in remaining] == ["Feature"]

    # Someone who cannot open the board learns nothing about its labels.
    as_user(stranger)
    assert client.get(labels_url(board_id)).status_code == 404
    sneaky = {"name": "Sneaky", "color": "green"}
    assert client.post(labels_url(board_id), json=sneaky).status_code == 404


def test_label_rules() -> None:
    owner = make_user("owner")
    board_id = own_board(owner)
    url = labels_url(board_id)

    assert client.post(url, json={"name": "x" * 17, "color": "red"}).status_code == 422
    assert client.post(url, json={"name": "   ", "color": "red"}).status_code == 422
    assert client.post(url, json={"name": "Teal", "color": "teal"}).status_code == 422
    assert client.delete(f"{url}/label-unknown").status_code == 404

    # Each color once per board, so eight labels at most; names may repeat.
    for color in database.LABEL_COLORS:
        assert client.post(url, json={"name": "Same", "color": color}).status_code == 201
    ninth = client.post(url, json={"name": "Ninth", "color": "red"})
    assert ninth.status_code == 422
    assert ninth.json()["code"] == "label_color_taken"

    # Taking another label's color is refused; saving a label unchanged is fine.
    red = next(label for label in client.get(url).json() if label["color"] == "red")
    assert client.patch(f"{url}/{red['id']}", json={"name": "Red", "color": "blue"}).status_code == 422
    assert client.patch(f"{url}/{red['id']}", json={"name": "Same", "color": "red"}).status_code == 200

    # Another board's colors are its own.
    other_id = client.post("/api/boards", json={"title": "Other"}).json()["id"]
    assert client.post(labels_url(other_id), json={"name": "Bug", "color": "red"}).status_code == 201


def test_deleting_a_label_takes_it_off_its_cards() -> None:
    owner = make_user("owner")
    board_id = own_board(owner)
    card_id = add_card(board_id, "Labelled")
    [label] = client.post(labels_url(board_id), json={"name": "Bug", "color": "red"}).json()
    # The card dialog applies labels in a later change; attach this one directly.
    run_sql("INSERT INTO card_labels(card_id, label_id) VALUES (%s, %s)", (card_id, label["id"]))
    assert client.get(labels_url(board_id)).json()[0]["cardCount"] == 1

    assert client.delete(f"{labels_url(board_id)}/{label['id']}").json() == []
    with database.connect() as connection, connection.cursor() as cursor:
        cursor.execute("SELECT COUNT(*) AS count FROM card_labels WHERE card_id = %s", (card_id,))
        assert cursor.fetchone()["count"] == 0


def card_label_names(board: dict, title: str) -> list[str]:
    names = {label["id"]: label["name"] for label in board["labels"]}
    card = next(card for card in board["cards"].values() if card["title"] == title)
    return sorted(names[label_id] for label_id in card["labelIds"])


def test_cards_carry_labels_of_their_board() -> None:
    owner, member = make_user("owner"), make_user("member")
    board_id = own_board(owner)
    client.post(f"/api/boards/{board_id}/members", json={"email": member})
    client.post(labels_url(board_id), json={"name": "Bug", "color": "red"})
    labels = client.post(labels_url(board_id), json={"name": "Feature", "color": "blue"}).json()
    bug, feature = (next(label for label in labels if label["name"] == name) for name in ("Bug", "Feature"))

    # The board brings its labels in palette order; a member creates a labelled card.
    as_user(member)
    new_card = {"columnId": f"{board_id}-col-backlog", "title": "Login", "labelIds": [bug["id"]]}
    board = client.post("/api/board/cards", json=new_card).json()
    assert [label["name"] for label in board["labels"]] == ["Feature", "Bug"]
    assert card_label_names(board, "Login") == ["Bug"]
    card_id = next(card["id"] for card in board["cards"].values() if card["title"] == "Login")

    # An edit with labelIds replaces them; one without keeps them.
    both = {"title": "Login", "labelIds": [bug["id"], feature["id"]]}
    assert card_label_names(client.patch(f"/api/board/cards/{card_id}", json=both).json(), "Login") == [
        "Bug",
        "Feature",
    ]
    board = client.patch(f"/api/board/cards/{card_id}", json={"title": "Login v2"}).json()
    assert card_label_names(board, "Login v2") == ["Bug", "Feature"]

    # A label of another board is rejected, and nothing is saved.
    other_id = own_board(make_user("other"))
    [foreign] = client.post(labels_url(other_id), json={"name": "Foreign", "color": "red"}).json()
    as_user(member)
    sneaky = {"title": "Sneaky", "labelIds": [foreign["id"]]}
    assert client.patch(f"/api/board/cards/{card_id}", json=sneaky).status_code == 404
    sneaky_card = {**new_card, "title": "Sneaky", "labelIds": [foreign["id"]]}
    assert client.post("/api/board/cards", json=sneaky_card).status_code == 404
    board = client.get(f"/api/boards/{board_id}").json()
    assert [card["title"] for card in board["cards"].values()] == ["Login v2"]
    assert card_label_names(board, "Login v2") == ["Bug", "Feature"]

    # Deleting a label takes it off the card.
    client.delete(f"{labels_url(board_id)}/{bug['id']}")
    board = client.get(f"/api/boards/{board_id}").json()
    assert card_label_names(board, "Login v2") == ["Feature"]


def messages_url(card_id: str) -> str:
    return f"/api/board/cards/{card_id}/messages"


def message_count(board_id: str, card_id: str) -> int:
    return client.get(f"/api/boards/{board_id}").json()["cards"][card_id]["messageCount"]


def test_members_post_messages_on_a_card() -> None:
    owner, member = make_user("owner"), make_user("member")
    board_id = own_board(owner)
    client.post(f"/api/boards/{board_id}/members", json={"email": member})
    card_id = add_card(board_id, "Thread")
    assert client.get(messages_url(card_id)).json() == []
    assert message_count(board_id, card_id) == 0

    # Owner and member both post; the thread is oldest first and marks your own.
    response = client.post(messages_url(card_id), json={"body": "  **Hi** from the owner  "})
    assert response.status_code == 201
    as_user(member)
    thread = client.post(messages_url(card_id), json={"body": "Hi back"}).json()
    assert [(m["author"], m["body"], m["mine"]) for m in thread] == [
        (owner, "**Hi** from the owner", False),
        (member, "Hi back", True),
    ]
    assert all(m["createdAt"].endswith("+00:00") and m["editedAt"] is None for m in thread)
    assert message_count(board_id, card_id) == 2

    # A blank message is rejected.
    assert client.post(messages_url(card_id), json={"body": "   "}).status_code == 422

    # Someone who cannot open the board sees nothing and posts nothing.
    as_user(make_user("stranger"))
    assert client.get(messages_url(card_id)).status_code == 404
    assert client.post(messages_url(card_id), json={"body": "Sneaky"}).status_code == 404


def test_only_the_author_edits_or_deletes_a_message() -> None:
    owner, member = make_user("owner"), make_user("member")
    board_id = own_board(owner)
    client.post(f"/api/boards/{board_id}/members", json={"email": member})
    card_id = add_card(board_id, "Thread")
    as_user(member)
    [message] = client.post(messages_url(card_id), json={"body": "Draft"}).json()
    message_url = f"{messages_url(card_id)}/{message['id']}"

    # Not even the board's owner may change someone else's message.
    as_user(owner)
    assert client.patch(message_url, json={"body": "Hijacked"}).status_code == 403
    assert client.delete(message_url).status_code == 403

    as_user(member)
    [edited] = client.patch(message_url, json={"body": "Final"}).json()
    assert edited["body"] == "Final"
    assert edited["editedAt"] is not None
    assert edited["createdAt"] == message["createdAt"]
    assert client.delete(message_url).json() == []
    assert client.delete(message_url).status_code == 404

    # A message id is only found under its own card.
    [other] = client.post(messages_url(card_id), json={"body": "Here"}).json()
    other_card = add_card(board_id, "Elsewhere")
    assert client.delete(f"{messages_url(other_card)}/{other['id']}").status_code == 404


def test_messages_outlive_their_author_and_go_with_their_card() -> None:
    owner, member = make_user("owner"), make_user("member")
    board_id = own_board(owner)
    client.post(f"/api/boards/{board_id}/members", json={"email": member})
    card_id = add_card(board_id, "Thread")
    as_user(member)
    client.post(messages_url(card_id), json={"body": "Bye"})

    # A deleted author's message stays, with no author.
    run_sql("DELETE FROM users WHERE username = %s", (member,))
    as_user(owner)
    [message] = client.get(messages_url(card_id)).json()
    assert (message["author"], message["mine"], message["body"]) == (None, False, "Bye")

    # Deleting the card deletes its thread.
    client.delete(f"/api/board/cards/{card_id}")
    with database.connect() as connection:
        left = database._one(
            connection, "SELECT COUNT(*) AS count FROM card_messages WHERE card_id = %s", (card_id,)
        )
    assert left["count"] == 0


PNG = b"\x89PNG\r\n\x1a\n" + b"pixels"
PDF = b"%PDF-1.7\n" + b"pages"


@pytest.fixture()
def uploads(tmp_path, monkeypatch):
    monkeypatch.setattr(attachments, "UPLOADS_DIR", tmp_path)
    return tmp_path


def files_url(card_id: str) -> str:
    return f"/api/board/cards/{card_id}/attachments"


def upload(card_id: str, name: str, data: bytes, content_type: str = "application/octet-stream"):
    return client.post(files_url(card_id), files={"file": (name, data, content_type)})


def attachment_count(board_id: str, card_id: str) -> int:
    return client.get(f"/api/boards/{board_id}").json()["cards"][card_id]["attachmentCount"]


def test_members_attach_files_to_a_card(uploads) -> None:
    owner, member = make_user("owner"), make_user("member")
    board_id = own_board(owner)
    client.post(f"/api/boards/{board_id}/members", json={"email": member})
    card_id = add_card(board_id, "Files")
    assert client.get(files_url(card_id)).json() == []
    assert attachment_count(board_id, card_id) == 0

    response = upload(card_id, "diagram.png", PNG)
    assert response.status_code == 201
    as_user(member)
    # The type comes from the bytes, not the name or the client's claim; any
    # folders in the name are dropped.
    files = upload(card_id, "C:\\Users\\me\\spec.pdf", PDF, "image/png").json()
    assert [(f["filename"], f["contentType"], f["size"], f["uploader"], f["mine"]) for f in files] == [
        ("diagram.png", "image/png", len(PNG), owner, False),
        ("spec.pdf", "application/pdf", len(PDF), member, True),
    ]
    assert attachment_count(board_id, card_id) == 2

    # The bytes are on disk, named by the attachment id, and served inline.
    pdf_id = files[1]["id"]
    assert (uploads / pdf_id).read_bytes() == PDF
    served = client.get(f"{files_url(card_id)}/{pdf_id}")
    assert served.status_code == 200
    assert served.content == PDF
    assert served.headers["content-type"] == "application/pdf"
    assert served.headers["content-disposition"].startswith("inline")
    assert served.headers["x-content-type-options"] == "nosniff"
    downloaded = client.get(f"{files_url(card_id)}/{pdf_id}?download=true")
    assert downloaded.headers["content-disposition"].startswith("attachment")

    # Someone who cannot open the board sees, fetches, and uploads nothing.
    as_user(make_user("stranger"))
    assert client.get(files_url(card_id)).status_code == 404
    assert client.get(f"{files_url(card_id)}/{pdf_id}").status_code == 404
    assert upload(card_id, "sneaky.png", PNG).status_code == 404


def test_only_allowed_types_up_to_10_mb_and_20_per_card(uploads) -> None:
    owner = make_user("owner")
    board_id = own_board(owner)
    card_id = add_card(board_id, "Limits")

    for name, data in [
        ("photo.jpg", b"\xff\xd8\xff\xe0jpeg"),
        ("anim.gif", b"GIF89a" + b"frames"),
        ("shot.webp", b"RIFF\x00\x00\x00\x00WEBPVP8 "),
    ]:
        assert upload(card_id, name, data).status_code == 201

    # Renaming a file does not get it past the type check.
    for name, data in [
        ("page.svg", b"<svg xmlns='http://www.w3.org/2000/svg'/>"),
        ("fake.png", b"<html><script>alert(1)</script></html>"),
        ("empty.pdf", b""),
    ]:
        response = upload(card_id, name, data)
        assert response.status_code == 415
        assert response.json()["detail"] == "Only PDF, PNG, JPG, GIF, or WEBP files can be attached"
        assert response.json()["code"] == "file_type"

    too_big = PNG + b"x" * (attachments.ATTACHMENT_MAX_BYTES - len(PNG) + 1)
    response = upload(card_id, "huge.png", too_big)
    assert (response.status_code, response.json()["code"]) == (413, "file_too_big")
    at_limit = too_big[:-1]
    assert upload(card_id, "big.png", at_limit).status_code == 201

    for index in range(attachments.ATTACHMENTS_PER_CARD - 4):
        assert upload(card_id, f"file-{index}.png", PNG).status_code == 201
    response = upload(card_id, "one-more.png", PNG)
    assert response.status_code == 409
    assert response.json() == {"detail": "A card can have at most 20 files", "code": "card_full"}
    assert attachment_count(board_id, card_id) == attachments.ATTACHMENTS_PER_CARD
    assert len(list(uploads.iterdir())) == attachments.ATTACHMENTS_PER_CARD


def test_the_uploader_or_the_board_owner_deletes_a_file(uploads) -> None:
    owner, member, other = make_user("owner"), make_user("member"), make_user("other")
    board_id = own_board(owner)
    for email in (member, other):
        client.post(f"/api/boards/{board_id}/members", json={"email": email})
    card_id = add_card(board_id, "Files")
    as_user(member)
    [first] = upload(card_id, "first.png", PNG).json()
    second = upload(card_id, "second.png", PNG).json()[1]
    assert (first["canDelete"], second["canDelete"]) == (True, True)

    # Another member may not delete it, and sees that they cannot.
    as_user(other)
    assert [f["canDelete"] for f in client.get(files_url(card_id)).json()] == [False, False]
    assert client.delete(f"{files_url(card_id)}/{first['id']}").status_code == 403
    assert (uploads / first["id"]).exists()

    # Its uploader may, and so may the board's owner; the file leaves the disk.
    as_user(member)
    assert [f["id"] for f in client.delete(f"{files_url(card_id)}/{first['id']}").json()] == [
        second["id"]
    ]
    as_user(owner)
    assert client.get(files_url(card_id)).json()[0]["canDelete"] is True
    assert client.delete(f"{files_url(card_id)}/{second['id']}").json() == []
    assert client.delete(f"{files_url(card_id)}/{second['id']}").status_code == 404
    assert list(uploads.iterdir()) == []

    # A file id is only found under its own card.
    [kept] = upload(card_id, "kept.png", PNG).json()
    other_card = add_card(board_id, "Elsewhere")
    assert client.get(f"{files_url(other_card)}/{kept['id']}").status_code == 404
    assert client.delete(f"{files_url(other_card)}/{kept['id']}").status_code == 404


def test_files_outlive_their_uploader_and_leave_the_disk_with_their_card(uploads) -> None:
    owner, member = make_user("owner"), make_user("member")
    board_id = own_board(owner)
    client.post(f"/api/boards/{board_id}/members", json={"email": member})
    card_id = add_card(board_id, "Files")
    as_user(member)
    [file] = upload(card_id, "keep.png", PNG).json()

    # A deleted uploader's file stays, with no uploader; the owner can still delete it.
    run_sql("DELETE FROM users WHERE username = %s", (member,))
    as_user(owner)
    [kept] = client.get(files_url(card_id)).json()
    assert (kept["uploader"], kept["mine"], kept["canDelete"]) == (None, False, True)

    # Deleting the card removes its files from the database and the disk.
    client.delete(f"/api/board/cards/{card_id}")
    assert not (uploads / file["id"]).exists()

    # So does deleting a board (with only completed cards left on it).
    second_board = client.post("/api/boards", json={"title": "Archive"}).json()["id"]
    done_card = add_card(second_board, "Done")
    [done_file] = upload(done_card, "done.pdf", PDF).json()
    client.post(f"/api/board/cards/{done_card}/complete")
    assert client.delete(f"/api/boards/{second_board}").status_code == 200
    assert not (uploads / done_file["id"]).exists()

    # And deleting a user removes the files on the boards they owned.
    leaver = make_user("leaver")
    leaver_board = own_board(leaver)
    [leaver_file] = upload(add_card(leaver_board, "Mine"), "mine.png", PNG).json()
    database.delete_user(
        next(u["id"] for u in database.list_users() if u["email"] == leaver)
    )
    assert not (uploads / leaver_file["id"]).exists()


def test_the_profile_shows_who_you_are_and_your_boards() -> None:
    owner, member = make_user("owner"), make_user("member")
    board_id = own_board(owner)
    client.post(f"/api/boards/{board_id}/members", json={"email": member})
    database.set_picture_url(member, "https://lh3.googleusercontent.com/a/member")

    as_user(member)
    profile = client.get("/api/profile").json()
    assert (profile["email"], profile["nickname"], profile["role"]) == (member, None, "user")
    assert profile["pictureUrl"] == "https://lh3.googleusercontent.com/a/member"
    assert client.get("/api/auth/session").json()["pictureUrl"] == profile["pictureUrl"]
    # Their own starter board first (owner), then the one shared with them (member).
    roles = [(board["isOwner"], board["ownerEmail"]) for board in profile["boards"]]
    assert roles == [(True, member), (False, owner)]
    assert profile["boards"][1]["id"] == board_id


def test_a_nickname_shows_instead_of_the_email(uploads) -> None:
    owner, member = make_user("owner"), make_user("member")
    board_id = own_board(owner)
    client.post(f"/api/boards/{board_id}/members", json={"email": member})
    as_user(member)
    card_id = add_card(board_id, "Named")
    client.post(messages_url(card_id), json={"body": "Hi"})
    upload(card_id, "named.png", PNG)

    # Only the nickname changes; it is trimmed.
    profile = client.patch("/api/profile", json={"nickname": "  Pathfinder  "}).json()
    assert (profile["nickname"], profile["email"]) == ("Pathfinder", member)

    # Everywhere the member's email is shown, their nickname comes with it.
    board = client.get(f"/api/boards/{board_id}").json()
    assert board["cards"][card_id]["createdByNickname"] == "Pathfinder"
    assert client.get(messages_url(card_id)).json()[0]["authorNickname"] == "Pathfinder"
    assert client.get(files_url(card_id)).json()[0]["uploaderNickname"] == "Pathfinder"
    members = client.get(f"/api/boards/{board_id}/members").json()
    assert [(m["email"], m["nickname"]) for m in members] == [(owner, None), (member, "Pathfinder")]
    assert next(u for u in database.list_users() if u["email"] == member)["nickname"] == "Pathfinder"

    # A board owner's nickname shows to those it is shared with.
    as_user(owner)
    client.patch("/api/profile", json={"nickname": "Ryder"})
    as_user(member)
    shared = next(board for board in client.get("/api/boards").json() if board["id"] == board_id)
    assert shared["ownerNickname"] == "Ryder"

    # Clearing it (only spaces) shows the email again.
    assert client.patch("/api/profile", json={"nickname": "   "}).json()["nickname"] is None


def test_an_admin_edits_nicknames_and_roles() -> None:
    admin, member = make_user("admin"), make_user("member")
    run_sql("UPDATE users SET role = 'admin' WHERE username = %s", (admin,))
    as_user(admin)

    def user(email: str) -> dict:
        return next(u for u in database.list_users() if u["email"] == email)

    def edit(email: str, body: dict):
        return client.patch(f"/api/users/{user(email)['id']}", json=body)

    assert edit(member, {"nickname": "Vetra", "role": "admin"}).status_code == 200
    assert (user(member)["nickname"], user(member)["role"]) == ("Vetra", "admin")
    # One field at a time leaves the other alone.
    edit(member, {"role": "user"})
    assert (user(member)["nickname"], user(member)["role"]) == ("Vetra", "user")
    edit(member, {"nickname": ""})
    assert (user(member)["nickname"], user(member)["role"]) == (None, "user")

    # Not your own admin role, and nothing else in that request is saved.
    response = edit(admin, {"nickname": "Ryder", "role": "user"})
    assert (response.status_code, response.json()["detail"]) == (400, "You cannot remove your own admin role")
    assert (user(admin)["nickname"], user(admin)["role"]) == (None, "admin")
    assert edit(admin, {"nickname": "Ryder"}).status_code == 200

    # The first user's nickname can change, but not their role.
    first = database.list_users()[0]
    assert client.patch(f"/api/users/{first['id']}", json={"role": "user"}).status_code == 400
    assert client.patch(f"/api/users/{first['id']}", json={"nickname": "Owner"}).status_code == 200
    assert database.list_users()[0]["nickname"] == "Owner"

    added = f"new-{token_hex(4)}@example.com"
    assert client.post("/api/users", json={"email": added, "nickname": "Jaal"}).status_code == 201
    assert user(added)["nickname"] == "Jaal"


def test_column_names_are_fixed() -> None:
    owner = make_user("owner")
    board_id = own_board(owner)
    fixed = ["Idea", "To Do", "In Progress", "Review", "Done"]

    def names() -> list[str]:
        return [column["title"] for column in client.get(f"/api/boards/{board_id}").json()["columns"]]

    assert names() == fixed
    # A name stored back when columns could be renamed no longer shows.
    run_sql("UPDATE `columns` SET title = 'Terminado' WHERE id = %s", (f"{board_id}-col-done",))
    assert names() == fixed
    rename = client.patch(f"/api/board/columns/{board_id}-col-done", json={"title": "Listo"})
    assert rename.status_code == 405


def test_the_starter_board_gets_the_fixed_names_too() -> None:
    assert database.column_title("col-backlog", "Backlog") == "Idea"
    assert database.column_title("board-x-col-done", "Terminado") == "Done"
    assert database.column_title("col-other", "Kept") == "Kept"


def test_everyone_starts_in_english_even_users_from_before_languages() -> None:
    member = make_user("member")
    as_user(member)
    client.patch("/api/profile", json={"nickname": "Vetra"})

    # Back to the schema before v12, then start again as a deploy does.
    run_sql("ALTER TABLE users DROP COLUMN language")
    run_sql("DELETE FROM schema_migrations WHERE version = 12")
    database.initialize_database()

    profile = client.get("/api/profile").json()
    assert (profile["language"], profile["nickname"]) == ("en", "Vetra")
    assert client.get("/api/auth/session").json()["language"] == "en"
    assert {user["language"] for user in database.list_users()} == {"en"}

    # A later start keeps a language that was already chosen.
    run_sql("UPDATE users SET language = 'es' WHERE username = %s", (member,))
    database.initialize_database()
    assert client.get("/api/profile").json()["language"] == "es"


def test_an_admin_sets_each_users_language() -> None:
    admin = make_user("admin")
    run_sql("UPDATE users SET role = 'admin' WHERE username = %s", (admin,))
    as_user(admin)
    email = f"new-{token_hex(4)}@example.com"
    body = {"email": email, "nickname": "Jaal", "language": "es"}

    def user(users: list[dict]) -> dict:
        return next(u for u in users if u["email"] == email)

    added = user(client.post("/api/users", json=body).json())
    assert added["language"] == "es"
    # Other changes leave the language alone, and the other way around.
    renamed = user(client.patch(f"/api/users/{added['id']}", json={"nickname": "Ama"}).json())
    assert (renamed["nickname"], renamed["language"]) == ("Ama", "es")
    changed = user(client.patch(f"/api/users/{added['id']}", json={"language": "en"}).json())
    assert (changed["nickname"], changed["language"]) == ("Ama", "en")


def test_users_choose_their_own_language_on_the_profile() -> None:
    member, other = make_user("member"), make_user("other")
    as_user(member)
    client.patch("/api/profile", json={"nickname": "Vetra"})

    # The role is not a user's to change: it is ignored.
    profile = client.patch("/api/profile", json={"language": "es", "role": "admin"}).json()
    assert (profile["language"], profile["nickname"], profile["role"]) == ("es", "Vetra", "user")
    assert client.get("/api/auth/session").json()["language"] == "es"
    renamed = client.patch("/api/profile", json={"nickname": "Nyx"}).json()
    assert (renamed["language"], renamed["nickname"]) == ("es", "Nyx")

    # Only their own.
    as_user(other)
    assert client.get("/api/profile").json()["language"] == "en"
