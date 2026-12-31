"""E06 : créer un compte, se connecter, réserver connecté, le pseudo sur la rue, et le code de
secours."""

import json
import re
import sqlite3
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from datetime import timedelta
from threading import Barrier, Lock

import pytest
from fastapi.testclient import TestClient
from samples import write_video

from vialo_api import accounts, cli, reception, states
from vialo_api.app import create_app
from vialo_api.models import Account, LoginSession, Mission, PasswordReset, new_id, now

PASSWORD = "motdepasse-tres-secret"
STREET = {"type": "LineString", "coordinates": [[-3.95, 5.294], [-3.949, 5.294]]}


@pytest.fixture
def client(tmp_path, storage):
    path = tmp_path / "rues.geojson"
    collection = [
        {"type": "Feature", "properties": {"name": name, "length_m": 111}, "geometry": STREET}
        for name in ("Rue A", "Rue B")
    ]
    path.write_text(json.dumps({"type": "FeatureCollection", "features": collection}), "utf-8")
    with TestClient(create_app(storage, streets=path)) as client:
        yield client


def register(client, pseudo="kofi.b", password=PASSWORD):
    return client.post("/api/accounts", json={"pseudo": pseudo, "password": password})


def sign_in(client, pseudo="kofi.b", password=PASSWORD):
    return client.post("/api/sessions", json={"pseudo": pseudo, "password": password})


def bearer(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


def signed_in(client, pseudo="kofi.b") -> dict:
    assert register(client, pseudo).status_code == 201
    return bearer(sign_in(client, pseudo).json()["token"])


def first_mission(client) -> dict:
    return client.get("/api/missions").json()[0]


def reserve(client, headers=None):
    return client.post(f"/api/missions/{first_mission(client)['id']}/reservation", headers=headers)


def everything_on_disk(storage) -> bytes:
    """La base et son journal, tels quels."""
    return b"".join(path.read_bytes() for path in storage.root.glob("db.sqlite*"))


def test_a_pseudo_is_taken_once_and_no_password_is_kept_in_clear(client, storage, sessions):
    assert register(client).status_code == 201

    for pseudo in ("kofi.b", "Kofi.B", "  kofi.b "):
        again = register(client, pseudo, "un-autre-mot-de-passe")
        assert (again.status_code, again.json()["code"]) == (409, "pseudo_taken"), pseudo

    with closing(sqlite3.connect(storage.database)) as base:
        rows = base.execute("SELECT pseudo, password_hash FROM account").fetchall()
    assert [pseudo for pseudo, _ in rows] == ["kofi.b"]
    assert rows[0][1].startswith("$argon2id$")
    assert PASSWORD.encode() not in everything_on_disk(storage)
    # Le refus n'a rien changé : le premier mot de passe ouvre toujours, pas l'autre.
    assert sign_in(client).status_code == 201
    assert sign_in(client, password="un-autre-mot-de-passe").status_code == 401


@pytest.mark.parametrize(
    "pseudo",
    ["", "ab", "a" * 21, "kofi b", "ko\nfi", "\u043aofi", "am\u00e9lie", ".kofi", "<b>kofi</b>"],
)
def test_a_pseudo_that_could_mislead_is_refused(client, pseudo):
    answer = register(client, pseudo)
    assert (answer.status_code, answer.json()["code"]) == (422, "invalid_pseudo")


@pytest.mark.parametrize("password", ["", "1234567", "a" * 129])
def test_a_password_too_short_or_too_long_is_refused_without_an_account(client, password):
    answer = register(client, password=password)
    assert (answer.status_code, answer.json()["code"]) == (422, "invalid_password")
    assert register(client).status_code == 201


def test_the_limits_of_pseudo_and_password_are_accepted(client):
    assert register(client, "abc", "12345678").status_code == 201
    assert register(client, "a" * 20, "a" * 128).status_code == 201
    assert sign_in(client, "a" * 20, "a" * 128).status_code == 201


def test_right_credentials_give_a_token_kept_only_as_a_fingerprint(client, storage):
    register(client, "Kofi.B")

    answer = sign_in(client, "kofi.b")

    assert answer.status_code == 201
    body = answer.json()
    assert set(body) == {"token", "pseudo"} and body["pseudo"] == "Kofi.B"
    assert len(body["token"]) >= 40
    assert body["token"].encode() not in everything_on_disk(storage)
    assert sign_in(client).json()["token"] != body["token"]


def test_wrong_credentials_get_the_same_answer_in_every_case(client):
    register(client)
    cases = [
        ("kofi.b", "mauvais-mot-de-passe"),
        ("inconnu", PASSWORD),
        ("inconnu", "mauvais-mot-de-passe"),
        ("kofi.b", ""),
        ("kofi.b", "a" * 5000),
        ("' OR 1=1 --", PASSWORD),
    ]

    answers = [sign_in(client, pseudo, password) for pseudo, password in cases]

    assert {answer.status_code for answer in answers} == {401}
    assert len({answer.content for answer in answers}) == 1
    assert answers[0].json()["code"] == "bad_credentials"


@pytest.mark.parametrize("field", ["pseudo", "password"])
@pytest.mark.parametrize("path", ["/api/accounts", "/api/sessions"])
def test_a_broken_character_in_json_is_refused_without_a_crash(client, path, field):
    body = {"pseudo": "kofi.b", "password": PASSWORD} | {field: "abcdefgh\ud800"}
    answer = client.post(
        path, content=json.dumps(body), headers={"Content-Type": "application/json"}
    )
    assert answer.status_code < 500


def test_a_malformed_request_does_not_echo_the_password(client):
    answer = client.post("/api/sessions", json={"password": PASSWORD})
    assert answer.status_code == 422 and PASSWORD not in answer.text


@pytest.mark.parametrize(
    "headers",
    [
        None,
        {"Authorization": "Bearer devine"},
        {"Authorization": "Bearer "},
        {"Authorization": "devine"},
        {"Authorization": "Basic a29maS5iOm1vdA=="},
    ],
)
def test_a_reservation_without_a_session_is_refused(client, headers):
    register(client)

    answer = reserve(client, headers)

    assert (answer.status_code, answer.json()["code"]) == (401, "session_required")
    assert first_mission(client)["state"] == "free"


def test_the_fingerprint_of_a_token_does_not_open_a_session(client, storage):
    signed_in(client)
    with closing(sqlite3.connect(storage.database)) as base:
        stored = base.execute("SELECT token_hash FROM session").fetchone()[0]

    assert reserve(client, bearer(stored)).status_code == 401


def test_signing_out_closes_that_session_only(client):
    phone = signed_in(client)
    other = bearer(sign_in(client).json()["token"])

    assert client.delete("/api/sessions", headers=phone).status_code == 204
    assert client.delete("/api/sessions", headers=phone).status_code == 204
    assert client.delete("/api/sessions").status_code == 401

    assert reserve(client, phone).status_code == 401
    assert reserve(client, other).status_code == 201


def film(tmp_path, storage, sessions, mission_id, reservation_id, seconds=46.0):
    reception.receive_capture(
        sessions,
        storage,
        source=write_video(tmp_path / "a.mp4", seconds=seconds),
        mission_id=mission_id,
        reservation_id=reservation_id,
        direction="out",
        position=0,
        segment_count=1,
    )


def test_a_filmed_street_carries_the_pseudo_for_anyone(client, tmp_path, storage, sessions):
    headers = signed_in(client, "aminata.k")
    mission_id = first_mission(client)["id"]
    held = reserve(client, headers).json()
    # Réservée : on ne dit pas encore qui part la filmer.
    assert first_mission(client)["author"] is None

    film(tmp_path, storage, sessions, mission_id, held["reservation_id"])
    assert client.get(f"/api/missions/{mission_id}").json()["author"] == "aminata.k"

    task = states.claim_next_task(sessions)
    states.publish_scene(sessions, task.id, new_id())

    # Sans compte : la carte, la visite et ses voisines s'ouvrent.
    mission = client.get(f"/api/missions/{mission_id}").json()
    assert (mission["state"], mission["author"]) == ("done", "aminata.k")
    assert first_mission(client)["author"] == "aminata.k"
    assert client.get(f"/api/missions/{mission_id}/neighbors").status_code == 200
    other = client.get("/api/missions").json()[1]
    assert other["author"] is None


def account_of_mission(sessions, mission_id) -> str | None:
    with sessions.begin() as session:
        return session.get_one(Mission, mission_id).account_id


def test_a_street_abandoned_or_refused_forgets_who_reserved_it(client, tmp_path, storage, sessions):
    headers = signed_in(client)
    mission_id = first_mission(client)["id"]

    token = reserve(client, headers).json()["reservation_token"]
    assert account_of_mission(sessions, mission_id) is not None
    # L'abandon n'a besoin que du jeton de la réservation.
    answer = client.delete(
        f"/api/missions/{mission_id}/reservation", headers={"X-Reservation-Token": token}
    )
    assert answer.status_code == 204
    assert account_of_mission(sessions, mission_id) is None

    held = reserve(client, headers).json()
    film(tmp_path, storage, sessions, mission_id, held["reservation_id"], seconds=200)
    assert first_mission(client)["state"] == "free"
    assert account_of_mission(sessions, mission_id) is None


def test_deleting_an_account_in_the_database_keeps_the_street(client, sessions):
    """Ce que le schéma garantit : sessions effacées avec le compte, rue gardée."""
    headers = signed_in(client)
    mission_id = first_mission(client)["id"]
    assert reserve(client, headers).status_code == 201

    with sessions.begin() as session:
        session.delete(session.query(Account).one())

    assert first_mission(client)["state"] == "reserved"
    assert account_of_mission(sessions, mission_id) is None
    assert client.delete("/api/sessions", headers=headers).status_code == 204
    assert reserve(client, headers).status_code == 401


NEW_PASSWORD = "un-nouveau-mot-de-passe"


def new_code(sessions, pseudo="kofi.b") -> str:
    return accounts.create_reset_code(sessions, pseudo)[0]


def reset(client, code, pseudo="kofi.b", password=NEW_PASSWORD):
    return client.post(
        "/api/accounts/password-reset",
        json={"pseudo": pseudo, "code": code, "password": password},
    )


def outcome(answer):
    return answer.status_code, answer.json().get("code")


def wrong(code: str, step: int = 1) -> str:
    return f"{(int(code) + step) % 10**6:06d}"


def move_clock(monkeypatch, delta: timedelta) -> None:
    moment = now() + delta
    monkeypatch.setattr(accounts, "now", lambda: moment)


BAD = (401, "bad_reset_code")


def test_the_command_shows_a_code_that_is_kept_only_as_a_fingerprint(client, storage, capsys):
    register(client, "Kofi.B")

    with pytest.raises(SystemExit) as stop:
        cli.main(["reset-code", "kofi.b"])

    assert stop.value.code == 0
    shown = capsys.readouterr().out
    code = re.search(r"Code de secours de Kofi\.B : ([0-9]{6})\n", shown).group(1)
    with closing(sqlite3.connect(storage.database)) as base:
        row = base.execute("SELECT code_hash, failed_attempts FROM password_reset").fetchone()
    assert row[0].startswith("$argon2id$") and row[1] == 0
    with closing(sqlite3.connect(storage.database)) as base:
        dump = "\n".join(base.iterdump())
    assert f"'{code}'" not in dump
    assert outcome(reset(client, code)) == (201, None)


def test_the_command_refuses_an_unknown_pseudo(client, sessions, capsys):
    register(client)

    with pytest.raises(SystemExit) as stop:
        cli.main(["reset-code", "kofi"])

    assert stop.value.code == 1
    said = capsys.readouterr()
    assert said.out == "" and "unknown_account" in said.err
    with sessions.begin() as session:
        assert session.query(PasswordReset).count() == 0


def test_a_code_keeps_its_leading_zeros(client, sessions, monkeypatch):
    register(client)
    monkeypatch.setattr(accounts.secrets, "randbelow", lambda _limit: 7)
    assert new_code(sessions) == "000007"
    assert outcome(reset(client, "7")) == BAD
    assert outcome(reset(client, "000007")) == (201, None)


def test_a_new_password_closes_the_old_sessions_and_opens_one(client, sessions):
    phone = signed_in(client, "Kofi.B")
    tablet = bearer(sign_in(client).json()["token"])
    neighbor = signed_in(client, "aminata.k")

    answer = reset(client, new_code(sessions), pseudo="  KOFI.B ")

    assert answer.status_code == 201
    assert set(answer.json()) == {"token", "pseudo"} and answer.json()["pseudo"] == "Kofi.B"
    assert sign_in(client).status_code == 401
    assert sign_in(client, password=NEW_PASSWORD).status_code == 201
    assert reserve(client, phone).status_code == 401
    assert reserve(client, tablet).status_code == 401
    assert reserve(client, bearer(answer.json()["token"])).status_code == 201
    # Les autres comptes ne sont pas touchés.
    assert sign_in(client, "aminata.k").status_code == 201
    other = client.get("/api/missions").json()[1]["id"]
    assert client.post(f"/api/missions/{other}/reservation", headers=neighbor).status_code == 201


def test_a_code_serves_once(client, sessions):
    register(client)
    code = new_code(sessions)
    assert reset(client, code).status_code == 201

    assert outcome(reset(client, code, password="encore-un-autre")) == BAD

    assert sign_in(client, password=NEW_PASSWORD).status_code == 201
    assert sign_in(client, password="encore-un-autre").status_code == 401


def test_a_new_code_cancels_the_previous_one(client, sessions, monkeypatch):
    register(client)
    drawn = iter([111111, 222222])
    monkeypatch.setattr(accounts.secrets, "randbelow", lambda _limit: next(drawn))
    first, second = new_code(sessions), new_code(sessions)

    assert outcome(reset(client, first)) == BAD
    assert outcome(reset(client, second)) == (201, None)


@pytest.mark.parametrize("age", [timedelta(minutes=15, seconds=1), timedelta(minutes=16)])
def test_an_expired_code_changes_nothing(client, sessions, monkeypatch, age):
    phone = signed_in(client)
    code = new_code(sessions)
    move_clock(monkeypatch, age)

    for _ in range(7):
        assert outcome(reset(client, code)) == (410, "reset_code_expired")
    # Un code faux reste un code faux, expiré ou non.
    assert outcome(reset(client, wrong(code))) == BAD

    assert sign_in(client).status_code == 201
    assert sign_in(client, password=NEW_PASSWORD).status_code == 401
    assert reserve(client, phone).status_code == 201


def test_a_code_still_serves_just_before_its_quarter_of_an_hour(client, sessions, monkeypatch):
    register(client)
    code = new_code(sessions)
    move_clock(monkeypatch, timedelta(minutes=14, seconds=50))

    assert reset(client, code).status_code == 201


def test_four_wrong_codes_leave_the_code_and_five_cancel_it(client, sessions):
    register(client)
    register(client, "aminata.k")
    spared = new_code(sessions, "aminata.k")
    code = new_code(sessions)
    for step in range(1, 5):
        assert outcome(reset(client, wrong(code, step))) == BAD
    assert reset(client, code).status_code == 201

    code = new_code(sessions)
    for step in range(1, 6):
        assert outcome(reset(client, wrong(code, step), password="pas-celui-ci")) == BAD
    assert outcome(reset(client, code, password="pas-celui-ci")) == BAD

    assert sign_in(client, password=NEW_PASSWORD).status_code == 201
    # Les essais d'un compte ne comptent pas pour un autre, et un nouveau code repart à zéro.
    assert reset(client, spared, pseudo="aminata.k").status_code == 201
    assert reset(client, new_code(sessions)).status_code == 201


def test_every_refused_code_gets_the_same_answer(client, sessions, monkeypatch):
    register(client)
    register(client, "sans.code")
    monkeypatch.setattr(accounts.secrets, "randbelow", lambda _limit: 123456)
    code = new_code(sessions)
    cases = [
        ("inconnu", code),
        ("' OR 1=1 --", code),
        ("", code),
        ("sans.code", code),
        ("kofi.b", "654321"),
        ("kofi.b", ""),
        ("kofi.b", "1" * 5000),
    ]

    answers = [reset(client, sent, pseudo=pseudo) for pseudo, sent in cases]

    assert {outcome(answer) for answer in answers} == {BAD}
    assert len({answer.content for answer in answers}) == 1


@pytest.mark.parametrize(
    "written",
    [
        " 123456",
        "123456\n",
        "123 456",
        "+123456",
        "1_23456",
        "0123456",
        "\u0661\u0662\u0663\u0664\u0665\u0666",
        "\uff11\uff12\uff13\uff14\uff15\uff16",
    ],
)
def test_only_six_plain_digits_are_the_code(client, sessions, monkeypatch, written):
    register(client)
    monkeypatch.setattr(accounts.secrets, "randbelow", lambda _limit: 123456)
    new_code(sessions)

    assert outcome(reset(client, written)) == BAD
    assert sign_in(client).status_code == 201


@pytest.mark.parametrize("password", ["", "1234567", "a" * 129])
def test_a_refused_new_password_costs_nothing(client, sessions, password):
    register(client)
    code = new_code(sessions)

    for _ in range(6):
        answer = reset(client, code, password=password)
        assert outcome(answer) == (422, "invalid_password")
    # Le même refus sans compte : il ne dit pas quel pseudo existe.
    assert reset(client, code, pseudo="inconnu", password=password).content == answer.content

    assert sign_in(client).status_code == 201
    assert reset(client, code).status_code == 201


def test_a_malformed_reset_does_not_echo_what_was_sent(client):
    answer = client.post(
        "/api/accounts/password-reset", json={"code": "418207", "password": NEW_PASSWORD}
    )
    assert outcome(answer) == (422, "bad_request")
    assert "418207" not in answer.text and NEW_PASSWORD not in answer.text


def together(count, call):
    """Lance `count` appels à la fois et rend leurs issues : « ok » ou le code du refus."""

    def one(index):
        try:
            call(index)
        except states.StateError as error:
            return error.code
        return "ok"

    with ThreadPoolExecutor(count) as pool:
        return list(pool.map(one, range(count)))


def test_codes_sent_all_at_once_get_five_tries_only(client, sessions, monkeypatch):
    register(client)
    code = new_code(sessions)
    with sessions.begin() as session:
        real = session.query(PasswordReset).one().code_hash
    matches, compared, lock = accounts._matches, [], Lock()

    def counted(password_hash, sent):
        if password_hash == real:
            with lock:
                compared.append(sent)
        return matches(password_hash, sent)

    monkeypatch.setattr(accounts, "_matches", counted)

    ends = together(
        20,
        lambda i: accounts.reset_password(sessions, "kofi.b", wrong(code, i + 1), NEW_PASSWORD),
    )

    assert ends == ["bad_reset_code"] * 20
    assert len(compared) == 5
    assert outcome(reset(client, code)) == BAD


def test_the_same_code_sent_twice_at_once_serves_once(client, sessions, monkeypatch):
    register(client)
    code = new_code(sessions)
    matches, both = accounts._matches, Barrier(2)

    def at_the_same_time(password_hash, sent):
        found = matches(password_hash, sent)
        both.wait(timeout=30)
        return found

    monkeypatch.setattr(accounts, "_matches", at_the_same_time)

    ends = together(
        2, lambda i: accounts.reset_password(sessions, "kofi.b", code, f"mot-de-passe-{i}")
    )

    assert sorted(ends) == ["bad_reset_code", "ok"]
    with sessions.begin() as session:
        assert session.query(LoginSession).count() == 1


def test_a_code_replaced_while_it_is_checked_no_longer_serves(client, sessions, monkeypatch):
    register(client)
    drawn = iter([111111, 222222])
    monkeypatch.setattr(accounts.secrets, "randbelow", lambda _limit: next(drawn))
    old = new_code(sessions)
    matches = accounts._matches

    def replaced_meanwhile(password_hash, sent):
        found = matches(password_hash, sent)
        monkeypatch.setattr(accounts, "_matches", matches)
        new_code(sessions)
        return found

    monkeypatch.setattr(accounts, "_matches", replaced_meanwhile)

    assert outcome(reset(client, old)) == BAD
    assert sign_in(client).status_code == 201
    assert reset(client, "222222").status_code == 201


def test_the_old_password_cannot_slip_a_session_in_during_a_reset(client, sessions, monkeypatch):
    register(client)
    code = new_code(sessions)
    matches = accounts._matches

    def reset_meanwhile(password_hash, password):
        found = matches(password_hash, password)
        monkeypatch.setattr(accounts, "_matches", matches)
        accounts.reset_password(sessions, "kofi.b", code, NEW_PASSWORD)
        return found

    monkeypatch.setattr(accounts, "_matches", reset_meanwhile)

    assert outcome(sign_in(client)) == (401, "bad_credentials")
    with sessions.begin() as session:
        assert session.query(LoginSession).count() == 1


def test_a_deleted_account_takes_its_code_with_it(client, sessions):
    register(client)
    new_code(sessions)

    with sessions.begin() as session:
        session.delete(session.query(Account).one())

    with sessions.begin() as session:
        assert session.query(PasswordReset).count() == 0
